// Steery's control panel in Herdr: the requests that wait on the person, the workspace's
// sessions (by what they do now, or by workstream), and a box for words to Steery. A session
// opens in Herdr: the tab that holds it, a new tab that resumes it, or its Watch tab.
//
// The copy in the layout (not a dialog) works while hidden too: it keeps Steery's event stream
// going, notifies new requests, counts them for the tab bar (shared `steery.asks`), and tells
// the herdr-bridge Pi extension which sessions here wait on their person (needs.json).

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, home, layout, nextCommand, notify, props, run, setShared, shared, theme, window } from "herdr";
import * as api from "./api.js";
import { Composer } from "./composer.js";
import {
  cardView, dayStart, dockPath, dockShown, eventChanges, groupSessions, heldPids, linksOf, mergeSessions,
  needsHere, personRequests, pickWorkspace, SERVER, sessionView, snoozeChoices, usageView,
} from "./model.js";
import { leaders, openInSteery, perform, planFor, watch } from "./opener.js";
import { PersonAction } from "./person.js";
import { credential, writeNeeds } from "./store.js";
import * as stream from "./stream.js";
import { button, icon, iconButton, spinner } from "./ui.js";

const TICK_MS = 2500;
/** How long after a change the list is read again (`soon`), and how often with no change
 *  (`quiet`; `poll` while the event stream is down), shown and hidden. */
const SHOWN = { soon: 0, quiet: 30000, poll: 5000 };
const HIDDEN = { soon: 10000, quiet: 60000, poll: 30000 };
const WORKSPACES_MS = 5 * 60000;
const TAGS_MS = 5 * 60000;
const USAGE_MS = 5 * 60000;
const STREAM_CHECK_MS = 15000;
/** needs.json is written again this often: its `at` says the panel still runs. */
const NEEDS_BEAT_MS = 30000;
/** How long Open waits for the new tab to show among Herdr's terminals (then `openPlan`
 *  finds it by its command) before it may run again. */
const OPENING_MS = 5000;
/** The requests already notified (ids), kept in shared state so each one notifies once. */
const NOTIFIED_KEPT = 200;
const NOTIFY_AT_ONCE = 3;

export class Panel {
  constructor(cx) {
    this.dock = !props()?.overlay; // the layout's copy
    this.key = null;
    this.connected = null; // null: not read yet
    this.workspaces = null;
    this.workspacesAt = 0;
    this.ws = null;
    this.sessions = null;
    this.fullAt = 0;
    this.allCards = [];
    this.cards = []; // what the Inbox shows
    this.tags = [];
    this.tagsAt = 0;
    this.usage = null;
    this.usageAt = 0;
    this.pgids = {};
    this.error = null;
    this.connectError = null;
    this.connecting = false;
    this.notice = null;
    this.expanded = null;
    this.snoozing = null; // the session whose snooze choices show
    this.copied = null;
    this.opening = {}; // session id -> until (ms)
    this.groupBy = localStorage.getItem("group-by") === "workstream" ? "workstream" : "status";
    this.folded = { snoozed: localStorage.getItem("snoozed-open") !== "true", parked: localStorage.getItem("parked-open") !== "true" };
    this.refreshing = false;
    this.lastRefresh = 0;
    this.wasShown = false;
    this.events = new stream.Follower();
    this.streamSize = 0;
    this.dirty = { cards: false, sessions: new Set() };
    this.streamUp = false;
    this.streamCheckedAt = 0;
    this.readingEvents = false;
    this.needsText = null;
    this.needsAt = 0;
    this.person = new PersonAction();
    if (checking()) return;
    this.composer = new Composer(this, "words");
    this.listPanel();
    if (this.dock) {
      cx.spawn(async (cx) => {
        for (;;) this.command(cx, await nextCommand());
      });
    }
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    this.tick(cx);
  }

  /** Herdr closes this copy. */
  async close() {
    this.composer?.release();
  }

  /** The workspace words go to (the composer asks). */
  workspace() {
    return this.ws?.id ?? null;
  }

  server() {
    return this.key?.server ?? SERVER;
  }

  /** The tab bar remembers each space's side panel among `workspace.panels`: listed there,
   *  Steery comes back with its space, as Search does. */
  listPanel() {
    if (!this.dock) return;
    const id = dockPath(layout(), "steery")?.at(-1)?.id;
    const listed = shared("workspace.panels");
    if (id && Array.isArray(listed) && !listed.includes(id)) setShared("workspace.panels", [...listed, id]);
  }

  /** On screen: the window is, and so is the block (or this is a dialog). */
  shown() {
    if (window()?.visible === false) return false;
    return !this.dock || dockShown(dockPath(layout(), "steery"));
  }

  /** A notification's click (`steery.ask:<id>`): the request in Steery. */
  command(cx, c) {
    const ask = /^ask:(.+)$/.exec(String(c ?? ""));
    if (!ask) return;
    const card = this.allCards.find((x) => x.id === ask[1]);
    openInSteery(cx, this.server(), card?.address ?? `steery://request/${ask[1]}?workspace=${this.workspace() ?? ""}`);
  }

  tick(cx) {
    const shown = this.shown();
    this.composer?.tick(cx);
    if (this.dock) {
      this.readEvents(cx);
      if (this.needsText !== null && Date.now() - this.needsAt >= NEEDS_BEAT_MS) this.tellNeeds(cx, true);
    }
    if (this.dock || shown) {
      const gap = shown ? SHOWN : HIDDEN;
      const since = Date.now() - this.lastRefresh;
      if ((shown && !this.wasShown) || this.dirty.cards || (this.dirty.sessions.size && since >= gap.soon)
        || since >= (this.streamUp ? gap.quiet : gap.poll)) this.refresh(cx);
    }
    this.wasShown = shown;
  }

  // ── Steery's event stream (the layout's copy) ─────────────────────────────

  /** Keeps the stream going for the shown workspace, and marks what its new events change. */
  readEvents(cx) {
    if (this.readingEvents) return;
    this.readingEvents = true;
    cx.spawn(async (cx) => {
      try {
        if (Date.now() - this.streamCheckedAt >= STREAM_CHECK_MS) {
          this.streamCheckedAt = Date.now();
          await this.keepStream();
        }
        const { workspace, events, restarted, size } = await this.events.next();
        this.streamSize = size;
        if (workspace !== this.ws?.id) return;
        // A new run starts at Steery's newest event: read everything again once.
        if (restarted) this.fullAt = 0;
        const changes = eventChanges(events);
        if (changes.cards || restarted) this.dirty.cards = true;
        for (const id of changes.sessions) this.dirty.sessions.add(id);
        if (size > stream.MAX_BYTES) this.streamCheckedAt = 0;
      } catch {
        // The next tick reads again.
      } finally {
        this.readingEvents = false;
      }
      if (this.dirty.cards || this.dirty.sessions.size) cx.notify();
    });
  }

  async keepStream() {
    if (!this.key || !this.ws) {
      this.streamUp = false;
      return;
    }
    const s = await stream.alive();
    if (!s.alive || s.workspace !== this.ws.id || this.streamSize > stream.MAX_BYTES) {
      await stream.start(this.key, this.ws.id);
      this.streamUp = false; // up once a check finds it running
      return;
    }
    this.streamUp = true;
  }

  // ── reading Steery ────────────────────────────────────────────────────────

  refresh(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    this.lastRefresh = Date.now();
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.load(cx);
      } finally {
        this.refreshing = false;
        this.lastRefresh = Date.now();
        cx.notify();
      }
    });
  }

  async load(cx) {
    const was = this.connected;
    this.key = await credential();
    this.connected = Boolean(this.key);
    if (!this.key) {
      // Another copy disconnected.
      if (this.dock && was) await this.quiet();
      return;
    }
    const shown = this.shown();
    let ids = [];
    try {
      if (!this.workspaces || Date.now() - this.workspacesAt > WORKSPACES_MS) {
        this.workspaces = await api.workspaces();
        this.workspacesAt = Date.now();
      }
      const ws = pickWorkspace(this.workspaces, localStorage.getItem("workspace"));
      if (!ws) throw new Error("Steery lists no workspace for this key.");
      if (ws.id !== this.ws?.id) {
        Object.assign(this, { sessions: null, tags: [], tagsAt: 0, usage: null, usageAt: 0, streamCheckedAt: 0 });
      }
      this.ws = ws;
      ids = [...this.dirty.sessions];
      this.dirty = { cards: false, sessions: new Set() };
      const full = this.sessions === null || !this.streamUp || Date.now() - this.fullAt >= (shown ? SHOWN : HIDDEN).quiet;
      const [rows, cards] = await Promise.all([
        full ? api.sessions(ws.id) : ids.length ? api.sessionsById(ws.id, ids) : null,
        api.cards(ws.id),
      ]);
      let sessions = this.sessions;
      if (full) {
        sessions = rows;
        this.fullAt = Date.now();
      } else if (rows) sessions = mergeSessions(sessions, rows, ids);
      this.pgids = await leaders(heldPids(sessions, this.key.parent));
      this.sessions = sessions;
      this.allCards = cards;
      this.cards = cards.filter((c) => c.inbox_shows);
      this.error = null;
      if (this.groupBy === "workstream" && Date.now() - this.tagsAt > TAGS_MS) {
        this.tags = await api.tags(ws.id);
        this.tagsAt = Date.now();
      }
      if (shown && Date.now() - this.usageAt > USAGE_MS) {
        this.usageAt = Date.now();
        this.usage = await api.usage(ws.id, dayStart()).catch(() => this.usage);
      }
      if (this.dock) {
        this.notifyNew(shown);
        if (shared("steery.asks") !== this.cards.length) setShared("steery.asks", this.cards.length);
        await this.tellNeeds(cx);
      }
    } catch (e) {
      for (const id of ids) this.dirty.sessions.add(id); // read again next time
      if (e?.connect) {
        this.connected = false;
        this.connectError = e.message;
        this.workspaces = null;
        if (this.dock) await this.quiet();
      } else {
        this.error = e?.message ?? String(e);
      }
    }
  }

  /** Notifies the requests not notified yet; while the panel shows, its list says it. */
  notifyNew(shown) {
    const kept = shared("steery.notified");
    const seen = new Set(Array.isArray(kept) ? kept : []);
    const fresh = this.cards.filter((c) => !seen.has(c.id));
    if (!fresh.length) return;
    if (!shown) {
      for (const c of fresh.slice(0, NOTIFY_AT_ONCE)) {
        const v = cardView(c);
        notify({ title: v.title, body: v.sub ? `Steery asks you · ${v.sub}` : "Steery asks you", level: "warning", action: { name: `steery.ask:${c.id}` } });
      }
      if (fresh.length > NOTIFY_AT_ONCE) notify({ title: `${fresh.length - NOTIFY_AT_ONCE} more requests wait on you in Steery`, level: "warning" });
    }
    setShared("steery.notified", [...fresh.map((c) => c.id), ...seen].slice(0, NOTIFIED_KEPT));
  }

  /** Writes needs.json when it changes, and every NEEDS_BEAT_MS (`beat`) so its `at` stays new. */
  async tellNeeds(cx, beat = false) {
    if (!this.key || !this.sessions) return;
    const needs = needsHere(this.sessions, this.allCards, this.key.parent);
    const text = JSON.stringify(needs);
    if (!beat && text === this.needsText) return;
    this.needsText = text;
    this.needsAt = Date.now();
    if (beat) cx.spawn(async () => writeNeeds(needs).catch(() => null));
    else await writeNeeds(needs).catch(() => null);
  }

  /** Disconnected: no stream, no count on the tab bar, nothing for the Pi extension. */
  async quiet() {
    this.streamUp = false;
    this.needsText = null;
    await stream.stop().catch(() => null);
    await writeNeeds(null).catch(() => null);
    setShared("steery.asks", 0);
  }

  // ── acting ────────────────────────────────────────────────────────────────

  connect(cx) {
    if (this.connecting) return;
    this.connecting = true;
    this.connectError = null;
    this.notice = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await api.connect();
        this.lastRefresh = 0;
        this.streamCheckedAt = 0;
      } catch (e) {
        this.connectError = e?.message ?? String(e);
      }
      this.connecting = false;
      this.refresh(cx);
    });
  }

  /** Forgets the key, and revokes it in a new tab: Steery's command line asks the person to
   *  sign in there, then deletes it. */
  disconnect(cx) {
    cx.spawn(async (cx) => {
      try {
        const revoke = await api.disconnect();
        await this.quiet();
        if (revoke) run("tab.new", { name: "Revoke the Steery key", folder: home(), argv: revoke });
      } catch (e) {
        this.notice = e?.message ?? String(e);
      }
      Object.assign(this, { workspaces: null, ws: null, sessions: null, cards: [], allCards: [], usage: null });
      this.refresh(cx);
    });
  }

  nextWorkspace(cx) {
    const list = this.workspaces ?? [];
    if (list.length < 2) return;
    const i = list.findIndex((w) => w.id === this.ws?.id);
    localStorage.setItem("workspace", list[(i + 1) % list.length].id);
    this.lastRefresh = 0;
    this.refresh(cx);
  }

  toggleGrouping(cx) {
    this.groupBy = this.groupBy === "workstream" ? "status" : "workstream";
    localStorage.setItem("group-by", this.groupBy);
    if (this.groupBy === "workstream" && !this.tags.length) {
      this.tagsAt = 0;
      this.lastRefresh = 0;
    }
    cx.notify();
  }

  toggleFold(cx, id) {
    this.folded[id] = !this.folded[id];
    localStorage.setItem(`${id}-open`, String(!this.folded[id]));
    cx.notify();
  }

  plan(session) {
    return planFor(session, this.key?.parent, this.pgids);
  }

  /** The row's first button (its double-click too). */
  open(cx, session) {
    const plan = this.plan(session);
    if (!plan || (plan.kind === "run" && this.opening[session.id] > Date.now())) return;
    const done = perform(cx, plan, session, this.ws?.id);
    if (plan.kind === "run") {
      this.opening[session.id] = Date.now() + OPENING_MS;
      this.lastRefresh = 0;
    }
    if (done === "copied") this.copied = session.id;
    cx.notify();
  }

  snooze(cx, session, choice) {
    this.snoozing = null;
    this.person.start(cx, this.ws.id, choice.snooze ? "Snoozing" : "Waking", personRequests.snooze(session.id, choice.snooze),
      () => this.dirty.sessions.add(session.id));
  }

  // ── drawing ───────────────────────────────────────────────────────────────

  header(t) {
    const several = (this.workspaces?.length ?? 0) > 1;
    const byWorkstream = this.groupBy === "workstream";
    return h_flex().h(40).px(12).gap(6).items_center().flex_none().border_b(1).border_color(t.border)
      .child(svg("mods/steery/ship-wheel.svg").size(14).text_color(t.muted))
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Steery"))
      .child(div().id("workspace").flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
        .when(several, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Show the next workspace")
          .on_click((_e, cx) => this.nextWorkspace(cx)))
        .child(several ? this.ws?.name ?? "" : ""))
      .when(Boolean(this.connected), (el) => el.child(iconButton(t, "group-by", icon(byWorkstream ? "layers" : "folder"),
        byWorkstream ? "Grouped by workstream: group by what they do" : "Grouped by what they do: group by workstream",
        (_e, cx) => this.toggleGrouping(cx))))
      .child(this.refreshing
        ? div().size(24).flex().items_center().justify_center().child(spinner(t, 13))
        : iconButton(t, "refresh", "mods/steery/refresh.svg", "Refresh", (_e, cx) => {
          this.fullAt = 0;
          this.usageAt = 0;
          this.refresh(cx);
        }))
      .child(iconButton(t, "dashboard", "mods/steery/external-link.svg", "Open Steery",
        (_e, cx) => cx.open_url(`${this.server()}/app`)));
  }

  connectView(t) {
    return v_flex().p(16).gap(10)
      .child(div().text_size(12.8).line_height("19px").text_color(t.muted)
        .child("See what your Steery sessions do, and open the ones on this computer in Herdr."))
      .child(div().text_size(11.5).line_height("17px").text_color(t.dim)
        .child("Connect makes a Steery key for this panel with the steery command on this computer. The key reads what you read in Steery. Herdr keeps the key in a file only you can read."))
      .when(Boolean(this.connectError), (el) => el.child(div().text_size(11.5).line_height("17px").text_color(t.blocked).child(this.connectError)))
      .child(h_flex().gap(8).items_center()
        .child(button(t, "connect", "Connect", (_e, cx) => this.connect(cx), { kind: "primary", disabled: this.connecting }))
        .when(this.connecting, (el) => el.child(spinner(t))));
  }

  sectionTitle(t, id, title, count, { fold = null } = {}) {
    return h_flex().id(`section-${id}`).h(28).px(12).gap(6).items_center().flex_none()
      .when(Boolean(fold), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(fold.click)
        .child(svg(icon(fold.open ? "chevron-down" : "chevron-right")).size(12).text_color(t.dim)))
      .child(div().min_w(0).truncate().text_size(11).font_semibold().text_color(t.dim).child(title.toUpperCase()))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(String(count)));
  }

  cardRow(t, card, now) {
    const v = cardView(card, now);
    return h_flex().id(`card-${v.id}`).min_h(42).px(12).py(6).gap(10).items_center().flex_none().cursor_pointer()
      .hover((s) => s.bg(t.hover)).tooltip("Answer in Steery")
      .on_click((_e, cx) => openInSteery(cx, this.server(), card.address))
      .child(div().size(8).flex_none().rounded(4).bg(t.blocked))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(12.8).text_color(t.foreground).child(v.title))
        .when(Boolean(v.sub), (el) => el.child(div().truncate().text_size(11.5).text_color(t.dim).child(v.sub))))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(v.age));
  }

  sessionRow(t, session, now) {
    const v = sessionView(session, this.key?.parent, now);
    const open = this.expanded === session.id;
    const plan = this.plan(session);
    return v_flex().flex_none()
      .child(h_flex().id(`row-${v.id}`).min_h(42).px(12).py(6).gap(10).items_center().cursor_pointer()
        .bg(open ? t.selected : t.surface).hover((s) => s.bg(open ? t.selected : t.hover))
        .on_click((e, cx) => {
          if (e.click_count >= 2) return this.open(cx, session);
          this.expanded = open ? null : session.id;
          this.copied = null;
          this.snoozing = null;
          cx.notify();
        })
        .child(div().size(8).flex_none().rounded(4).bg(t[v.color] ?? t.dim))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().text_size(12.8).text_color(t.foreground).child(v.title))
          .when(Boolean(v.sub), (el) => el.child(div().truncate().text_size(11.5).text_color(t.dim).child(v.sub))))
        .when(plan?.kind === "focus", (el) => el.child(div().id(`in-${v.id}`).tooltip("Open in a Herdr tab")
          .child(svg(icon("terminal")).size(12).text_color(t.muted))))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(v.age)))
      .when(open, (el) => el.child(this.details(t, session, v, plan)));
  }

  details(t, session, v, plan) {
    const opening = plan?.kind === "run" && this.opening[session.id] > Date.now();
    const running = plan?.kind === "running";
    const herdr = {
      focus: { label: "Show in Herdr", tooltip: "Show the tab that runs it" },
      run: { label: opening ? "Opening…" : "Open in Herdr", tooltip: plan?.command, disabled: opening },
      copy: { label: this.copied === session.id ? "Copied" : "Copy command", tooltip: `Run on ${plan?.machine}: ${plan?.command}` },
      running: plan?.machine
        ? { label: "Copy command", disabled: true, tooltip: `Steery's own run works in it on ${plan.machine}.` }
        : { label: "Open in Herdr", disabled: true, tooltip: "Steery's own pi run works in it. It opens in Herdr once that run stops." },
      held: { label: "Open in Herdr", disabled: true, tooltip: plan?.machine ? `Open on ${plan.machine}` : `A terminal outside Herdr holds it (pid ${plan?.pid})` },
      url: { label: "Open", tooltip: plan?.url },
    }[plan?.kind];
    // While Steery's run works in it, its Watch tab is where to follow it.
    const watchButton = button(t, `watch-${v.id}`, "Watch", () => watch(session, this.ws?.id),
      { kind: running ? "primary" : "plain", tooltip: running ? "Follow Steery's run in a Herdr tab" : "Its conversation in a Herdr tab" });
    const choices = snoozeChoices(session);
    const links = linksOf(session);
    return v_flex().px(30).pb(8).pt(2).gap(8).bg(t.selected)
      .when(Boolean(v.line), (el) => el.child(div().text_size(11.5).line_height("16px").text_color(t.muted).child(v.line)))
      .when(running, (el) => el.child(div().text_size(11).line_height("15px").text_color(t.dim)
        .child(plan.machine
          ? `Steery's own run works in it on ${plan.machine}.`
          : "Steery's own pi run works in it. Open in Herdr waits until that run stops.")))
      .when(links.length > 0, (el) => el.child(h_flex().gap(6).flex_wrap().children(links.map((l, i) =>
        h_flex().id(`link-${v.id}-${i}`).h(22).px(7).gap(5).items_center().rounded(5).bg(t.raised).cursor_pointer()
          .hover((s) => s.bg(t.hover)).tooltip(l.url).on_click((_e, cx) => cx.open_url(l.url))
          .child(svg("mods/steery/external-link.svg").size(11).text_color(t.dim))
          .child(div().max_w(220).truncate().text_size(11).text_color(t.muted).child(l.label))))))
      .child(h_flex().gap(6).flex_wrap()
        .when(running, (el) => el.child(watchButton))
        .when(Boolean(herdr), (el) => el.child(button(t, `open-${v.id}`, herdr.label, (_e, cx) => this.open(cx, session),
          { kind: running ? "plain" : "primary", disabled: Boolean(herdr.disabled), tooltip: herdr.tooltip })))
        .when(!running, (el) => el.child(watchButton))
        .child(button(t, `steery-${v.id}`, "Open in Steery", (_e, cx) => openInSteery(cx, this.server(), session.address)))
        .when(choices.length > 0, (el) => el.child(button(t, `snooze-${v.id}`, session.snooze ? "Unsnooze" : "Snooze", (_e, cx) => {
          if (session.snooze) return this.snooze(cx, session, choices[0]);
          this.snoozing = this.snoozing === session.id ? null : session.id;
          cx.notify();
        }, { disabled: this.person.busy, tooltip: session.snooze?.label }))))
      .when(this.snoozing === session.id && !session.snooze, (el) => el.child(h_flex().gap(6).flex_wrap().items_center()
        .child(div().text_size(11).text_color(t.dim).child("Snooze for"))
        .children(choices.map((c) => button(t, `snooze-${v.id}-${c.id}`, c.label, (_e, cx) => this.snooze(cx, session, c))))));
  }

  list(t) {
    const now = Date.now();
    const groups = groupSessions(this.sessions, { by: this.groupBy, tags: this.tags });
    const out = [];
    if (this.cards.length) {
      out.push(this.sectionTitle(t, "asks", "Asks you", this.cards.length));
      for (const c of this.cards) out.push(this.cardRow(t, c, now));
    }
    for (const g of groups) {
      const fold = g.folds ? { open: !this.folded[g.id], click: (_e, cx) => this.toggleFold(cx, g.id) } : null;
      out.push(this.sectionTitle(t, g.id, g.title, g.sessions.length, { fold }));
      if (!fold || fold.open) for (const s of g.sessions) out.push(this.sessionRow(t, s, now));
    }
    if (!groups.length && !this.cards.length) {
      out.push(div().px(12).py(10).text_size(12).text_color(t.dim).child("No sessions in the last three days."));
    }
    return out;
  }

  footer(t) {
    const usage = usageView(this.usage);
    return h_flex().h(30).px(12).gap(6).items_center().flex_none().border_t(1).border_color(t.border)
      .child(div().id("usage").flex_1().min_w(0).truncate().text_size(11).text_color(t.dim)
        .when(Boolean(usage), (el) => el.tooltip(usage.tip))
        .child(usage?.text ?? `Connected to ${this.server().replace(/^https?:\/\//, "")}`))
      .child(div().id("disconnect").text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip(`Forget the panel's key for ${this.server().replace(/^https?:\/\//, "")}, and revoke it in a new tab`)
        .on_click((_e, cx) => this.disconnect(cx)).child("Disconnect"));
  }

  render() {
    const t = theme();
    const body = v_flex().id("steery-list").flex_1().min_h(0).overflow_y_scrollbar().pb(8);
    const loading = (el) => el.child(h_flex().px(12).py(10).gap(8).items_center().text_size(12).text_color(t.dim).child(spinner(t)).child("Loading"));
    let content;
    if (this.connected === null) content = loading(body);
    else if (!this.connected) content = body.child(this.connectView(t));
    else if (this.sessions === null && !this.error) content = loading(body);
    else content = body.children(this.list(t));
    const ready = Boolean(this.connected && this.sessions && this.composer);
    const target = ready && this.expanded ? this.sessions.find((s) => s.id === this.expanded) ?? null : null;
    return v_flex().id("steery").size_full().min_h(0).bg(t.surface).text_color(t.foreground)
      .child(this.header(t))
      .when(Boolean(this.notice), (el) => el.child(div().px(12).py(8).text_size(11.5).line_height("16px").text_color(t.blocked).child(this.notice)))
      .when(Boolean(this.error), (el) => el.child(div().px(12).py(8).text_size(11.5).line_height("16px").text_color(t.blocked).child(this.error)))
      .child(content)
      .when(Boolean(this.person.job), (el) => el.child(this.person.bar(t, "panel")))
      .when(ready, (el) => el.child(this.composer.render(t, {
        target,
        clear: (_e, cx) => {
          this.expanded = null;
          cx.notify();
        },
      })))
      .when(Boolean(this.connected), (el) => el.child(this.footer(t)));
  }
}
