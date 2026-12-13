// Steery's control panel in Herdr: the requests that wait on the person, and the
// workspace's sessions by what they do now. A session opens in Herdr: the tab that holds it,
// or a new tab that resumes it with the command its machine reported.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, exec, home, layout, props, run, setShared, shared, spaces, terminals, theme, window } from "herdr";
import * as api from "./api.js";
import { cardView, dockPath, dockShown, groupSessions, heldPids, openPlan, openUrl, parsePgids, pickWorkspace, runCommand, SERVER, sessionView } from "./model.js";
import { credential } from "./store.js";
import { button, icon, iconButton, spinner } from "./ui.js";

const TICK_MS = 2500;
const POLL_MS = 5000;
const WORKSPACES_MS = 5 * 60000;
/** How long Open waits for the new tab to show among Herdr's terminals (then `openPlan`
 *  finds it by its command) before it may run again. */
const OPENING_MS = 5000;

export class Panel {
  constructor(cx) {
    this.key = null;
    this.connected = null; // null: not read yet
    this.workspaces = null;
    this.workspacesAt = 0;
    this.workspace = null;
    this.sessions = null;
    this.cards = [];
    this.pgids = {};
    this.error = null;
    this.connectError = null;
    this.connecting = false;
    this.notice = null;
    this.expanded = null;
    this.copied = null;
    this.opening = {}; // session id -> until (ms)
    this.parkedOpen = localStorage.getItem("parked-open") === "true";
    this.refreshing = false;
    this.lastRefresh = 0;
    this.wasShown = false;
    if (checking()) return;
    this.listPanel();
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    this.tick(cx);
  }

  /** The tab bar remembers each space's side panel among `workspace.panels`: listed there,
   *  Steery comes back with its space, as Search does. */
  listPanel() {
    if (props()?.overlay) return;
    const id = dockPath(layout(), "steery")?.at(-1)?.id;
    const listed = shared("workspace.panels");
    if (id && Array.isArray(listed) && !listed.includes(id)) setShared("workspace.panels", [...listed, id]);
  }

  /** On screen: the window is, and so is the block (or this is a dialog). */
  shown() {
    if (window()?.visible === false) return false;
    return Boolean(props()?.overlay) || dockShown(dockPath(layout(), "steery"));
  }

  tick(cx) {
    const shown = this.shown();
    if (shown && (!this.wasShown || Date.now() - this.lastRefresh > POLL_MS)) this.refresh(cx);
    this.wasShown = shown;
  }

  refresh(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.load();
      } finally {
        this.refreshing = false;
        this.lastRefresh = Date.now();
        cx.notify();
      }
    });
  }

  async load() {
    this.key = await credential();
    this.connected = Boolean(this.key);
    if (!this.key) return;
    try {
      if (!this.workspaces || Date.now() - this.workspacesAt > WORKSPACES_MS) {
        this.workspaces = await api.workspaces();
        this.workspacesAt = Date.now();
      }
      const workspace = pickWorkspace(this.workspaces, localStorage.getItem("workspace"));
      if (!workspace) throw new Error("Steery lists no workspace for this key.");
      if (workspace.id !== this.workspace?.id) this.sessions = null;
      this.workspace = workspace;
      const [sessions, cards] = await Promise.all([api.sessions(workspace.id), api.cards(workspace.id)]);
      this.pgids = await leaders(heldPids(sessions, this.key.parent));
      this.sessions = sessions;
      this.cards = cards.filter((c) => c.inbox_shows);
      this.error = null;
    } catch (e) {
      if (e?.connect) {
        this.connected = false;
        this.connectError = e.message;
        this.workspaces = null;
      } else {
        this.error = e?.message ?? String(e);
      }
    }
  }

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
        if (revoke) run("tab.new", { name: "Revoke the Steery key", folder: home(), argv: revoke });
      } catch (e) {
        this.notice = e?.message ?? String(e);
      }
      this.workspaces = null;
      this.workspace = null;
      this.sessions = null;
      this.cards = [];
      this.refresh(cx);
    });
  }

  nextWorkspace(cx) {
    const list = this.workspaces ?? [];
    if (list.length < 2) return;
    const i = list.findIndex((w) => w.id === this.workspace?.id);
    localStorage.setItem("workspace", list[(i + 1) % list.length].id);
    this.lastRefresh = 0;
    this.refresh(cx);
  }

  plan(session) {
    return openPlan(session, this.key?.parent, terminals(), this.pgids);
  }

  /** The row's Open (its double-click too): show the tab that holds it, resume it in a new
   *  tab, copy the command for another machine, follow its app's link, or, while Steery's
   *  own run works in it, watch that run in Steery. */
  open(cx, session) {
    const plan = this.plan(session);
    if (!plan || (plan.kind === "run" && this.opening[session.id] > Date.now())) return;
    if (plan.kind === "focus") run("agent.focus", { terminal: plan.terminal });
    else if (plan.kind === "run") {
      const [command, args] = runCommand(plan, session, spaces());
      run(command, args);
      this.opening[session.id] = Date.now() + OPENING_MS;
      this.lastRefresh = 0;
    } else if (plan.kind === "copy") {
      cx.write_to_clipboard(plan.command);
      this.copied = session.id;
    } else if (plan.kind === "url") cx.open_url(plan.url);
    else if (plan.kind === "running") this.openInSteery(cx, session.address);
    cx.notify();
  }

  openInSteery(cx, address) {
    const url = openUrl(this.key?.server, address);
    if (url) cx.open_url(url);
  }

  // ── drawing ────────────────────────────────────────────────────────────

  header(t) {
    const several = (this.workspaces?.length ?? 0) > 1;
    return h_flex().h(40).px(12).gap(8).items_center().flex_none().border_b(1).border_color(t.border)
      .child(svg("mods/steery/ship-wheel.svg").size(14).text_color(t.muted))
      .child(div().flex_none().text_size(13).font_semibold().text_color(t.foreground).child("Steery"))
      .child(div().id("workspace").flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim)
        .when(several, (el) => el.cursor_pointer().hover((s) => s.text_color(t.foreground)).tooltip("Show the next workspace")
          .on_click((_e, cx) => this.nextWorkspace(cx)))
        .child(several ? this.workspace?.name ?? "" : ""))
      .child(this.refreshing
        ? div().size(24).flex().items_center().justify_center().child(spinner(t, 13))
        : iconButton(t, "refresh", "mods/steery/refresh.svg", "Refresh", (_e, cx) => this.refresh(cx)))
      .child(iconButton(t, "dashboard", "mods/steery/external-link.svg", "Open Steery",
        (_e, cx) => cx.open_url(`${this.key?.server ?? SERVER}/app`)));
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
      .child(div().text_size(11).font_semibold().text_color(t.dim).child(title.toUpperCase()))
      .child(div().text_size(11).text_color(t.dim).child(String(count)));
  }

  cardRow(t, card, now) {
    const v = cardView(card, now);
    return h_flex().id(`card-${v.id}`).min_h(42).px(12).py(6).gap(10).items_center().flex_none().cursor_pointer()
      .hover((s) => s.bg(t.hover)).tooltip("Answer in Steery")
      .on_click((_e, cx) => this.openInSteery(cx, card.address))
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
    // While Steery's run works in it, Steery is where to watch it.
    const steery = button(t, `steery-${v.id}`, "Open in Steery", (_e, cx) => this.openInSteery(cx, session.address),
      { kind: running ? "primary" : "plain", tooltip: running ? "Watch Steery's run" : null });
    return v_flex().px(30).pb(8).pt(2).gap(8).bg(t.selected)
      .when(Boolean(v.line), (el) => el.child(div().text_size(11.5).line_height("16px").text_color(t.muted).child(v.line)))
      .when(running, (el) => el.child(div().text_size(11).line_height("15px").text_color(t.dim)
        .child(plan.machine
          ? `Steery's own run works in it on ${plan.machine}.`
          : "Steery's own pi run works in it. Open in Herdr waits until that run stops.")))
      .child(h_flex().gap(6).flex_wrap()
        .when(running, (el) => el.child(steery))
        .when(Boolean(herdr), (el) => el.child(button(t, `open-${v.id}`, herdr.label, (_e, cx) => this.open(cx, session),
          { kind: running ? "plain" : "primary", disabled: Boolean(herdr.disabled), tooltip: herdr.tooltip })))
        .when(!running, (el) => el.child(steery)));
  }

  list(t) {
    const now = Date.now();
    const groups = groupSessions(this.sessions);
    const out = [];
    if (this.cards.length) {
      out.push(this.sectionTitle(t, "asks", "Asks you", this.cards.length));
      for (const c of this.cards) out.push(this.cardRow(t, c, now));
    }
    for (const g of groups) {
      const parked = g.id === "parked";
      const fold = parked ? { open: this.parkedOpen, click: (_e, cx) => this.toggleParked(cx) } : null;
      out.push(this.sectionTitle(t, g.id, g.title, g.sessions.length, { fold }));
      if (!parked || this.parkedOpen) for (const s of g.sessions) out.push(this.sessionRow(t, s, now));
    }
    if (!groups.length && !this.cards.length) {
      out.push(div().px(12).py(10).text_size(12).text_color(t.dim).child("No sessions in the last three days."));
    }
    return out;
  }

  toggleParked(cx) {
    this.parkedOpen = !this.parkedOpen;
    localStorage.setItem("parked-open", String(this.parkedOpen));
    cx.notify();
  }

  footer(t) {
    return h_flex().h(30).px(12).gap(6).items_center().flex_none().border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(`Connected to ${this.key?.server?.replace(/^https?:\/\//, "") ?? "Steery"}`))
      .child(div().id("disconnect").text_size(11).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .tooltip("Forget the panel's key, and revoke it in a new tab").on_click((_e, cx) => this.disconnect(cx)).child("Disconnect"));
  }

  render() {
    const t = theme();
    const body = v_flex().id("steery-list").flex_1().min_h(0).overflow_y_scrollbar().pb(8);
    let content;
    if (this.connected === null) content = body.child(h_flex().px(12).py(10).gap(8).items_center().text_size(12).text_color(t.dim).child(spinner(t)).child("Loading"));
    else if (!this.connected) content = body.child(this.connectView(t));
    else if (this.sessions === null && !this.error) content = body.child(h_flex().px(12).py(10).gap(8).items_center().text_size(12).text_color(t.dim).child(spinner(t)).child("Loading"));
    else content = body.children(this.list(t));
    return v_flex().id("steery").size_full().min_h(0).bg(t.surface).text_color(t.foreground)
      .child(this.header(t))
      .when(Boolean(this.notice), (el) => el.child(div().px(12).py(8).text_size(11.5).line_height("16px").text_color(t.blocked).child(this.notice)))
      .when(Boolean(this.error), (el) => el.child(div().px(12).py(8).text_size(11.5).line_height("16px").text_color(t.blocked).child(this.error)))
      .child(content)
      .when(Boolean(this.connected), (el) => el.child(this.footer(t)));
  }
}

/** { pid: process group } of the pids that hold sessions here. */
async function leaders(pids) {
  if (!pids.length) return {};
  const r = await exec("ps", ["-o", "pid=,pgid=", "-p", pids.join(",")]).catch(() => null);
  return parsePgids(r?.stdout);
}
