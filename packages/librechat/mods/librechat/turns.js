// Sending a message and following its answer as it streams in. A chat's messages live in
// the panel's memory; this changes them in place, saves the chat when a turn starts and
// when it ends, and tells the panel (`owner.changed`) so it redraws, keeps the view at the
// bottom, or notifies when nobody was looking.

import * as stream from "./stream.js";
import { chatTitle, emptyTurn, finishTurn, foldEvents, parseSse, sendRequest, storedTurn } from "./model.js";
import { saveChat } from "./store.js";

const FAST_MS = 250; // the panel shows: text appears as it comes
const SLOW_MS = 1000; // hidden: only the end matters
const ALIVE_MS = 10000; // how often a run that writes nothing is checked for a dead curl

/** A chat as it goes on disk: live turns folded down, stream offsets left out. */
export const serialize = (chat) => ({
  ...chat,
  messages: chat.messages.map((m) => (m.role === "assistant" ? { role: "assistant", at: m.at, run: m.run ?? null, turn: storedTurn(m.turn ?? emptyTurn()) } : m)),
});

const save = (chat) => saveChat(serialize(chat)).catch(() => null);

export class Turns {
  /** `owner`: `serverOf(chat)`, `shown()`, `changed(cx, chat, { done })`. */
  constructor(owner) {
    this.owner = owner;
    this.following = new Set();
  }

  send(cx, chat, text) {
    const server = this.owner.serverOf(chat);
    const body = sendRequest(chat, text);
    const now = Date.now();
    chat.messages.push({ role: "user", text, at: now });
    if (!chat.title) chat.title = chatTitle(text);
    const msg = { role: "assistant", at: now, run: null, turn: { ...emptyTurn(), status: "starting" } };
    chat.messages.push(msg);
    chat.updated = now;
    this.owner.changed(cx, chat, {});
    cx.spawn(async (cx) => {
      try {
        if (!server) throw new Error("This chat's server was removed.");
        msg.run = await stream.start(server, body);
        msg.turn.status = "running";
        this.owner.changed(cx, chat, {});
        await save(chat);
        if (msg.cancelled) await stream.stop(msg.run);
      } catch (e) {
        msg.turn.status = "failed";
        msg.turn.error = e?.message ?? String(e);
        await save(chat);
        this.owner.changed(cx, chat, { done: true });
        return;
      }
      await this.follow(cx, chat, msg);
    });
  }

  /** Stop: curl ends, LibreChat stops the run, the turn ends as "Stopped". */
  async stop(chat) {
    const msg = [...chat.messages].reverse().find((m) => m.role === "assistant");
    if (!msg || (msg.turn?.status !== "running" && msg.turn?.status !== "starting")) return;
    msg.cancelled = true;
    if (msg.run) await stream.stop(msg.run);
  }

  /** Follows the turns left running by an earlier copy (a reload, a layout switch). */
  resume(cx, chats) {
    for (const chat of chats) {
      for (const msg of chat.messages) {
        if (msg.role !== "assistant" || (msg.turn?.status !== "running" && msg.turn?.status !== "starting")) continue;
        if (!msg.run) {
          msg.turn.status = "failed";
          msg.turn.error = "Interrupted before it was sent.";
          save(chat);
          continue;
        }
        cx.spawn(async (cx) => this.follow(cx, chat, msg));
      }
    }
  }

  /** Reads the run's file as it grows, folding the stream into the message, until curl ends. */
  async follow(cx, chat, msg) {
    if (this.following.has(msg)) return;
    this.following.add(msg);
    const turn = emptyTurn();
    msg.turn = turn;
    let seen = 0;
    let lastCheck = Date.now();
    try {
      for (;;) {
        let r = await stream.read(msg.run);
        if (r.sse.length > seen) {
          const { events, next } = parseSse(r.sse, seen);
          seen = next;
          if (events.length) {
            foldEvents(events, turn);
            this.owner.changed(cx, chat, {});
          }
        }
        if (!r.done && !r.gone && Date.now() - lastCheck > ALIVE_MS) {
          lastCheck = Date.now();
          if (!(await stream.alive(msg.run))) {
            await cx.sleep(500);
            r = await stream.read(msg.run);
            if (!r.done) r = { ...r, gone: true };
          }
        }
        if (r.done || r.gone) {
          foldEvents(parseSse(r.sse, seen).events, turn);
          if (r.gone && !r.done && turn.status === "running" && !msg.cancelled) {
            turn.status = "failed";
            turn.error = "Interrupted: the request stopped before the answer ended (the computer restarted, or curl was killed).";
          }
          finishTurn(turn, { http: r.http, exit: r.exit, stderr: r.stderr, body: r.sse, cancelled: msg.cancelled });
          const run = msg.run;
          msg.run = null;
          chat.updated = Date.now();
          await save(chat);
          await stream.clean(run);
          this.owner.changed(cx, chat, { done: true });
          return;
        }
        await cx.sleep(this.owner.shown() ? FAST_MS : SLOW_MS);
      }
    } finally {
      this.following.delete(msg);
    }
  }
}
