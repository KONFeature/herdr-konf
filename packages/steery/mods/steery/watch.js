// A session's Watch tab: its conversation as Steery keeps it (what its person typed, what its
// agent wrote and thought, its timeline lines), live while it works, with a box for words to
// it. Herdr opens it as a tab whose only pane is this mod (`props`: `{ watch: <session id>,
// workspace }`), so a run Steery started, on this computer or another, is followed beside the
// terminals. It reads Steery's event stream that the panel keeps, and the session again when
// Steery names it as moved.

import { div, svg } from "gpui-kit";
import { h_flex, ScrollHandle, TextView, v_flex } from "gpui-base";
import { checking, theme, window } from "herdr";
import * as api from "./api.js";
import { Composer } from "./composer.js";
import { ago, conversation, eventChanges, heldPids, linksOf, personRequests, SERVER, sessionView, snoozeChoices } from "./model.js";
import { leaders, openInSteery, perform, planFor } from "./opener.js";
import { PersonAction } from "./person.js";
import { credential } from "./store.js";
import * as stream from "./stream.js";
import { button, spinner } from "./ui.js";

const TICK_MS = 2000;
/** Read again this long after Steery names the session as moved, and this often with no
 *  event (`POLL_MS` with no stream for its workspace). */
const SOON_MS = 2000;
const QUIET_MS = 20000;
const POLL_MS = 5000;
/** The newest items drawn. */
const SHOWN_ITEMS = 150;
const THOUGHT_CHARS = 600;

const STANDING = {
  starting: "Starting", thinking: "Thinking", calling: "Running a tool", recovering: "Recovering",
  needs_human: "Needs you", failed: "Failed", waiting: "Waiting", idle: "Quiet", parked: "Parked",
};

export class Watch {
  constructor(cx, { watch, workspace }) {
    this.id = watch;
    this.ws = workspace ?? null;
    this.session = null;
    this.key = null;
    this.error = null;
    this.loading = false;
    this.lastLoad = 0;
    this.dirty = true;
    this.events = new stream.Follower();
    this.streamUp = false;
    this.reading = false;
    this.pgids = {};
    this.copied = false;
    this.snoozing = false;
    this.scroll = ScrollHandle.new();
    this.pin = true; // scroll to the end on the next drawing
    this.last = 0;
    this.person = new PersonAction();
    if (checking()) return;
    this.composer = new Composer(this, `watch-${watch}`);
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    this.tick(cx);
  }

  /** Herdr closes this copy. */
  async close() {
    this.composer?.release();
  }

  workspace() {
    return this.ws;
  }

  server() {
    return this.key?.server ?? SERVER;
  }

  tick(cx) {
    this.composer?.tick(cx);
    if (window()?.visible === false) return;
    this.readEvents(cx);
    const since = Date.now() - this.lastLoad;
    if ((this.dirty && since >= SOON_MS) || since >= (this.streamUp ? QUIET_MS : POLL_MS)) this.load(cx);
  }

  /** Reads the panel's event stream: Steery names this session when it changes. */
  readEvents(cx) {
    if (this.reading) return;
    this.reading = true;
    cx.spawn(async () => {
      try {
        const { workspace, events, restarted } = await this.events.next();
        this.streamUp = workspace === this.ws;
        if (this.streamUp && (restarted || eventChanges(events).sessions.has(this.id))) this.dirty = true;
      } catch {
        this.streamUp = false;
      } finally {
        this.reading = false;
      }
    });
  }

  /** Whether the view is (about) at its end, as last laid out. */
  atBottom() {
    const o = this.scroll.offset(), v = this.scroll.viewport_size(), c = this.scroll.content_size();
    return !c.height || o.y + v.height >= c.height - 40;
  }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    this.dirty = false;
    this.lastLoad = Date.now();
    cx.spawn(async (cx) => {
      try {
        this.key = await credential();
        if (!this.key) throw new Error("Connect the Steery panel to follow this session.");
        if (!this.ws) throw new Error("This tab names no Steery workspace. Open it again from the Steery panel.");
        const end = this.atBottom();
        const s = await api.session(this.ws, this.id);
        this.pgids = await leaders(heldPids([s], this.key.parent));
        this.session = s;
        if (end) this.pin = true;
        this.error = null;
      } catch (e) {
        this.error = e?.message ?? String(e);
      } finally {
        this.loading = false;
        cx.notify();
      }
    });
  }

  snooze(cx, choice) {
    const s = this.session;
    this.snoozing = false;
    this.person.start(cx, this.ws, choice.snooze ? "Snoozing" : "Waking", personRequests.snooze(s.id, choice.snooze), () => {
      this.dirty = true;
    });
  }

  // ── drawing ───────────────────────────────────────────────────────────────

  header(t, s) {
    const v = sessionView(s, this.key?.parent);
    const facts = [STANDING[s.standing] ?? s.standing, s.machine, [s.model, s.thinking].filter(Boolean).join(" "),
      typeof s.context_left === "number" ? `${Math.round(s.context_left * 100)}% context left` : null, s.snooze?.label].filter(Boolean);
    const plan = planFor(s, this.key?.parent, this.pgids);
    const herdr = {
      focus: { label: "Show in Herdr", tooltip: "Show the tab that runs it" },
      run: { label: "Open in Herdr", tooltip: plan?.command },
      copy: { label: this.copied ? "Copied" : "Copy command", tooltip: `Run on ${plan?.machine}: ${plan?.command}` },
      url: { label: "Open", tooltip: plan?.url },
    }[plan?.kind];
    const choices = snoozeChoices(s);
    const links = linksOf(s);
    return v_flex().flex_none().px(14).py(10).gap(6).border_b(1).border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .child(div().size(9).flex_none().rounded(5).bg(t[v.color] ?? t.dim))
        .child(div().flex_1().min_w(0).truncate().text_size(14).font_semibold().text_color(t.foreground).child(v.title))
        .when(this.loading, (el) => el.child(spinner(t)))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(Date.now() - (Date.parse(s.last_seen_at ?? "") || Date.now())))))
      .child(div().truncate().text_size(11.5).text_color(t.dim).child(facts.join(" · ")))
      .when(Boolean(s.chapter), (el) => el.child(div().truncate().text_size(11.5).text_color(t.muted).child(`Chapter: ${s.chapter}`)))
      .when(Boolean(s.going?.words), (el) => el.child(div().truncate().text_size(11.5).text_color(t.muted).child(`Now: ${s.going.words}`)))
      .child(h_flex().gap(6).flex_wrap().items_center()
        .when(Boolean(herdr), (el) => el.child(button(t, "w-open", herdr.label, (_e, cx) => {
          if (perform(cx, plan, s, this.ws) === "copied") this.copied = true;
          cx.notify();
        }, { kind: "primary", tooltip: herdr.tooltip })))
        .child(button(t, "w-steery", "Open in Steery", (_e, cx) => openInSteery(cx, this.server(), s.address)))
        .when(choices.length > 0, (el) => el.child(button(t, "w-snooze", s.snooze ? "Unsnooze" : "Snooze", (_e, cx) => {
          if (s.snooze) return this.snooze(cx, choices[0]);
          this.snoozing = !this.snoozing;
          cx.notify();
        }, { disabled: this.person.busy })))
        .children(links.map((l, i) => h_flex().id(`w-link-${i}`).h(22).px(7).gap(5).items_center().rounded(5).bg(t.raised)
          .cursor_pointer().hover((st) => st.bg(t.hover)).tooltip(l.url).on_click((_e, cx) => cx.open_url(l.url))
          .child(svg("mods/steery/external-link.svg").size(11).text_color(t.dim))
          .child(div().max_w(260).truncate().text_size(11).text_color(t.muted).child(l.label)))))
      .when(this.snoozing && !s.snooze, (el) => el.child(h_flex().gap(6).flex_wrap().items_center()
        .child(div().text_size(11).text_color(t.dim).child("Snooze for"))
        .children(choices.map((c) => button(t, `w-snooze-${c.id}`, c.label, (_e, cx) => this.snooze(cx, c))))));
  }

  item(t, it) {
    if (it.kind === "person") {
      return v_flex().flex_none().gap(3).px(10).py(7).rounded(8).bg(t.raised)
        .child(div().text_size(11).font_semibold().text_color(t.dim).child("You"))
        .child(TextView.markdown(`w-${it.key}`, it.text).selectable(true).text_size(12.8).text_color(t.foreground));
    }
    if (it.kind === "agent") {
      return div().flex_none().child(TextView.markdown(`w-${it.key}`, it.text).selectable(true).text_size(12.8).text_color(t.foreground));
    }
    if (it.kind === "thought") {
      const text = it.text.length > THOUGHT_CHARS ? `${it.text.slice(0, THOUGHT_CHARS).trimEnd()}…` : it.text;
      return div().flex_none().pl(10).border_l(2).border_color(t.border)
        .child(TextView.markdown(`w-${it.key}`, text).selectable(true).text_size(11.5).text_color(t.dim));
    }
    return h_flex().flex_none().gap(8).items_start()
      .child(div().mt(5).size(6).flex_none().rounded(3).bg(t.accent))
      .child(div().flex_1().min_w(0).text_size(11.5).line_height("16px").font_medium().text_color(t.muted).child(it.text));
  }

  render() {
    const t = theme();
    const s = this.session;
    const root = v_flex().id("steery-watch").size_full().min_h(0).bg(t.surface).text_color(t.foreground);
    if (!s) {
      return root.child(h_flex().p(14).gap(8).items_center().text_size(12).text_color(this.error ? t.blocked : t.dim)
        .when(!this.error, (el) => el.child(spinner(t)))
        .child(this.error ?? "Loading the session"));
    }
    const items = conversation(s).slice(-SHOWN_ITEMS).map((it) => this.item(t, it));
    items.push(div().flex_none().h(1).w_full());
    this.last = items.length - 1;
    if (this.pin) {
      this.pin = false;
      this.scroll.scroll_to_item(this.last);
    }
    return root
      .child(this.header(t, s))
      .when(Boolean(this.error), (el) => el.child(div().px(14).py(6).text_size(11.5).text_color(t.blocked).child(this.error)))
      .child(v_flex().id("w-items").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .px(14).py(12).gap(12).children(items))
      .when(Boolean(this.person.job), (el) => el.child(this.person.bar(t, "watch")))
      .when(Boolean(this.composer), (el) => el.child(this.composer.render(t, { target: s })));
  }
}
