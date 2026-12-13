// The box where the person writes words for Steery, as the person: into one session
// (`sessions.steer`), or, with no session, where Steery decides (`throws.put`). A judged throw
// comes back `deciding`; once `held`, the box says where it goes, and the person sends it on
// (`throws.submit`) or withdraws it, as Steery's own box does.

import { div } from "gpui-kit";
import { h_flex, Textarea, TextareaState, v_flex } from "gpui-base";
import * as api from "./api.js";
import { enterToSend, personRequests, throwView } from "./model.js";
import { PersonAction } from "./person.js";
import { button, spinner } from "./ui.js";

/** How often a deciding throw is read again. */
const DECIDING_MS = 1500;

export class Composer {
  /** `owner.workspace()`: the workspace id the words go to. */
  constructor(owner, id) {
    this.owner = owner;
    this.id = id;
    this.person = new PersonAction();
    this.focused = false;
    this.placing = null; // { id, view, readAt, reading }: a judged throw on its way
    this.sent = null; // what the last words became, shown under the box
    this.state = TextareaState.new({ placeholder: "Words for Steery…", value: "" });
    this.state.set_auto_grow(1, 6);
    this.state.on("change", (_e, cx) => cx.notify());
    this.state.on("focus", (_e, cx) => { this.focused = true; cx.notify(); });
    this.state.on("blur", (_e, cx) => { this.focused = false; cx.notify(); });
    this.target = null;
    this.state.on("submit", (e, cx) => {
      const words = enterToSend(this.state.value(), e, this.state.selected_range()?.end ?? null);
      if (words !== null) this.send(cx, words);
    });
  }

  release() {
    this.state.release();
  }

  /** Sends the words to `this.target` (a session row), else to Steery's judge. */
  send(cx, words) {
    const workspace = this.owner.workspace();
    if (!words || !workspace || this.placing) return;
    const session = this.target;
    const label = session ? "Sending" : "Asking Steery where the words go";
    const started = this.person.start(cx, workspace, label, personRequests.words(words, session?.id), (out) => {
      this.state.set_value("");
      if (session) this.sent = `Sent to “${session.topic || "the session"}”.`;
      else this.placing = { id: out?.id, view: throwView(out), readAt: Date.now() };
    });
    if (started) this.sent = null;
  }

  /** The owner's tick: reads a deciding throw again. */
  tick(cx) {
    const p = this.placing;
    if (!p || p.reading || p.view?.state !== "deciding" || Date.now() - p.readAt < DECIDING_MS) return;
    p.reading = true;
    cx.spawn(async (cx) => {
      try {
        p.view = throwView(await api.asPerson(this.owner.workspace(), personRequests.read(p.id))) ?? p.view;
      } catch (e) {
        p.view = { state: "stopped", text: e?.message ?? String(e) };
      }
      p.reading = false;
      p.readAt = Date.now();
      cx.notify();
    });
  }

  /** Sends the held throw where Steery put it, or withdraws it. */
  settle(cx, go) {
    const p = this.placing;
    if (!p) return;
    const request = go ? personRequests.submit(p.id) : personRequests.withdraw(p.id);
    this.person.start(cx, this.owner.workspace(), go ? "Sending" : "Withdrawing", request, () => {
      this.placing = null;
      this.sent = go ? `Sent: ${p.view?.text ?? ""}` : "Withdrawn.";
    });
  }

  placingRow(t) {
    const p = this.placing;
    const v = p.view ?? { state: "deciding", text: "" };
    const row = h_flex().gap(6).items_center().flex_wrap();
    if (v.state === "deciding") {
      return row.child(spinner(t)).child(div().flex_1().min_w(0).text_size(11.5).text_color(t.muted).child(`Steery decides: ${v.text}`));
    }
    if (v.state === "held") {
      return row.child(div().flex_1().min_w(0).text_size(11.5).line_height("16px").text_color(t.foreground).child(v.text))
        .child(button(t, `${this.id}-go`, "Send", (_e, cx) => this.settle(cx, true), { kind: "primary" }))
        .child(button(t, `${this.id}-withdraw`, "Withdraw", (_e, cx) => this.settle(cx, false)));
    }
    return row.child(div().flex_1().min_w(0).text_size(11.5).text_color(v.state === "stopped" ? t.blocked : t.muted).child(v.text))
      .child(button(t, `${this.id}-ok`, "OK", (_e, cx) => { this.placing = null; cx.notify(); }));
  }

  /** `target`: the session the words go to (null: Steery decides). `clear`: a click on the
   *  target's ✕, or null when the target is fixed (a Watch tab). */
  render(t, { target, clear = null }) {
    this.target = target;
    const empty = !this.state.value().trim();
    const to = target ? `To “${target.topic || target.id}”` : "To Steery: it picks the session";
    return v_flex().flex_none().px(12).py(8).gap(6).border_t(1).border_color(t.border)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(to))
        .when(Boolean(target && clear), (el) => el.child(div().id(`${this.id}-clear`).px(4).rounded(4).text_size(11).text_color(t.dim)
          .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Let Steery pick the session").on_click(clear).child("✕"))))
      .child(Textarea.new(this.state).w_full().min_h(30).px(9).py(6).rounded(7).border_1()
        .border_color(this.focused ? t.accent : t.input).bg(t.background).text_size(12.5).text_color(t.foreground))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.sent ?? "Enter sends, Shift+Enter starts a new line"))
        .child(button(t, `${this.id}-send`, "Send", (_e, cx) => this.send(cx, this.state.value().trim()),
          { kind: "primary", disabled: empty || this.person.busy || Boolean(this.placing) })))
      .when(Boolean(this.placing), (el) => el.child(this.placingRow(t)))
      .when(Boolean(this.person.job), (el) => el.child(this.person.bar(t, this.id)));
  }
}
