// The sandboxes of every saved server: status, repo, when it pauses, and, once opened
// in Herdr, its agents' status. A row's actions open it as a Herdr machine, pause,
// resume, detach or destroy it.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, layout, machines as liveMachines, notify, openOverlay, props, setShared, shared, spaces, theme, window } from "herdr";
import * as api from "./api.js";
import { attach, detach, listMachines, openSpace } from "./machines.js";
import { attachments, detachGone, dockPath, dockShown, duration, machineSpaces, sandboxView, sortSandboxes, sshProblem, sshTarget } from "./model.js";
import { registerKey, setUpSsh, sshStatus } from "./ssh.js";
import { servers } from "./store.js";
import { button, icon, spinner, statusColor } from "./ui.js";

const POLL_MS = 20000;
const SSH_CHECK_MS = 10 * 60000;
const SWEEP_MS = 60000;
const AGENT_LABEL = { blocked: "needs you", done: "done", working: "working", idle: "idle" };

export class Panel {
  constructor(cx) {
    this.mine = localStorage.getItem("mine") !== "false";
    this.data = {}; // server name -> { sandboxes, error, check: { key, connection, ok } }
    this.machines = [];
    this.busy = {}; // "<server>/<id>" -> what it is doing
    this.errors = {}; // "<server>/<id>" -> what went wrong
    this.expanded = null;
    this.confirm = null; // { key, until }: Destroy asks once
    this.copied = null;
    this.refreshing = false;
    this.lastRefresh = 0;
    this.wasShown = false;
    this.lastSweep = 0;
    this.sweeping = false;
    if (checking()) return;
    this.listPanel();
    cx.timer.every(3000, (cx) => this.tick(cx));
    this.refresh(cx);
  }

  /** The tab bar remembers each space's side panel among `workspace.panels` (the panel
   *  stack's child ids): listed there, Atelier comes back with its space, as Search does. */
  listPanel() {
    if (props()?.overlay) return;
    const id = dockPath(layout(), "atelier")?.at(-1)?.id;
    const listed = shared("workspace.panels");
    if (id && Array.isArray(listed) && !listed.includes(id)) setShared("workspace.panels", [...listed, id]);
  }

  /** Shown on screen: the window is, and so is the block (or this is a dialog). */
  shown() {
    if (window()?.visible === false) return false;
    return Boolean(props()?.overlay) || dockShown(dockPath(layout(), "atelier"));
  }

  tick(cx) {
    const shown = this.shown();
    // A server added or changed in its dialog loads at once.
    const stale = servers().some((s) => this.data[s.name]?.tried !== `${s.url}|${s.alias}`);
    if (shown && (stale || !this.wasShown || Date.now() - this.lastRefresh > POLL_MS)) this.refresh(cx);
    else if (this.confirm && Date.now() > this.confirm.until) { this.confirm = null; cx.notify(); }
    this.wasShown = shown;
    if (!this.sweeping && Date.now() - this.lastSweep > SWEEP_MS) this.sweep(cx);
  }

  /** Detaches the machines of sandboxes destroyed elsewhere (`detachGone`), every minute,
   *  hidden too (a copy lives on while its block is in the layout). It asks hc only when
   *  Herdr knows a remote machine, and the server only about machines not connected. */
  sweep(cx) {
    this.lastSweep = Date.now();
    if (!liveMachines().some((m) => m.name)) return;
    this.sweeping = true;
    cx.spawn(async (cx) => {
      try {
        const done = await detachGone(await listMachines(), servers(), {
          lookup: api.sandbox,
          detach,
          skip: (c) => Boolean(this.busy[`${c.server.name}/${c.sandboxId}`]),
        });
        for (const c of done) {
          notify({ title: `Detached ${c.machine}`, body: `Its sandbox is gone from ${c.server.name}: destroyed, or no longer yours to reach.`, level: "info" });
        }
        if (done.length) {
          this.machines = await listMachines().catch(() => this.machines);
          cx.notify();
        }
      } catch {}
      this.sweeping = false;
    });
  }

  refresh(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        this.machines = await listMachines().catch(() => this.machines);
        await Promise.all(servers().map((s) => this.load(s)));
      } finally {
        this.refreshing = false;
        this.lastRefresh = Date.now();
        cx.notify();
      }
    });
  }

  /** One server's sandboxes; its ssh setup is checked when its address or alias changes,
   *  and every 10 minutes (a key expires, a config changes). */
  async load(server) {
    const entry = (this.data[server.name] ??= {});
    const key = `${server.url}|${server.alias}`;
    entry.tried = key;
    try {
      entry.sandboxes = await api.sandboxes(server, { mine: this.mine });
      entry.error = null;
      entry.signIn = false;
      if (entry.check?.key !== key || Date.now() - entry.check.at > SSH_CHECK_MS) {
        const connection = await api.connection(server);
        const status = await sshStatus(server, connection);
        entry.check = { key, at: Date.now(), connection, status, problem: sshProblem(status, server) };
      }
    } catch (e) {
      entry.error = e?.message ?? String(e);
      entry.signIn = Boolean(e?.signIn);
    }
  }

  /** The ssh fix the server's warning offers: set it up, or add this computer's key. */
  fixSsh(cx, server) {
    const entry = this.data[server.name];
    const check = entry?.check;
    if (!check?.problem?.fix || entry.fixing) return;
    entry.fixing = true;
    entry.fixError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (check.problem.fix === "register") await registerKey(server, check.status.keyPath);
        else await setUpSsh(server, check.connection);
        entry.check = null;
        await this.load(server);
      } catch (e) {
        entry.fixError = e?.message ?? String(e);
      }
      entry.fixing = false;
      cx.notify();
    });
  }

  /** Runs one sandbox action, then reloads its server. `step(label)` updates the row. */
  act(cx, server, sb, label, work) {
    const key = `${server.name}/${sb.id}`;
    if (this.busy[key]) return;
    this.busy[key] = label;
    delete this.errors[key];
    this.confirm = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const step = (text) => { this.busy[key] = text; cx.notify(); };
      try {
        await work(cx, step);
      } catch (e) {
        this.errors[key] = e?.message ?? String(e);
      }
      delete this.busy[key];
      this.machines = await listMachines().catch(() => this.machines);
      await this.load(server);
      cx.notify();
    });
  }

  open(cx, server, sb, machine) {
    this.act(cx, server, sb, "Opening", async (cx, step) => {
      if (sb.status !== "running") {
        step("Resuming");
        await api.resume(server, sb.id);
      }
      step("Connecting");
      const name = machine?.name ?? (await attach(server, sb.id));
      step("Opening");
      await openSpace(cx, name, sb.folder);
    });
  }

  // Herdr reconnects to a machine it knows, and connecting wakes a paused sandbox:
  // pausing and destroying detach it first.
  pause(cx, server, sb, machine) {
    this.act(cx, server, sb, "Pausing", async () => {
      if (machine) await detach(machine.name);
      await api.pause(server, sb.id);
    });
  }

  destroy(cx, server, sb, machine) {
    const key = `${server.name}/${sb.id}`;
    if (this.confirm?.key !== key || Date.now() > this.confirm.until) {
      this.confirm = { key, until: Date.now() + 5000 };
      cx.notify();
      return;
    }
    this.act(cx, server, sb, "Destroying", async () => {
      if (machine) await detach(machine.name);
      await api.destroy(server, sb.id);
    });
  }

  setMine(cx, mine) {
    if (mine === this.mine) return;
    this.mine = mine;
    localStorage.setItem("mine", String(mine));
    for (const entry of Object.values(this.data)) entry.sandboxes = null;
    this.refresh(cx);
  }

  openConsole(cx, server, sb) {
    cx.open_url(`${server.url}/sandboxes/${encodeURIComponent(sb.id)}`);
  }

  serverDialog(name, { signIn = false } = {}) {
    const props = { view: "server", ...(name ? { name } : {}), ...(signIn ? { signIn } : {}) };
    openOverlay({ mod: "atelier", props, kind: "dialog", width: 520 });
  }

  spawnDialog(server) {
    openOverlay({ mod: "atelier", props: { view: "spawn", server: server.name }, kind: "dialog", width: 560, height: 0.8 });
  }

  // ── drawing ────────────────────────────────────────────────────────────

  header(t) {
    const seg = (id, text, on, click) => div().id(id).px(8).h(22).flex().items_center().rounded(5).text_size(11.5)
      .bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(click).child(text);
    return h_flex().h(40).px(12).gap(8).items_center().flex_none().border_b(1).border_color(t.border)
      .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("Atelier"))
      .child(h_flex().p(2).gap(2).rounded(7).bg(t.chrome).border_1().border_color(t.border)
        .child(seg("mine", "Mine", this.mine, (_e, cx) => this.setMine(cx, true)))
        .child(seg("all", "All", !this.mine, (_e, cx) => this.setMine(cx, false))))
      .child(div().id("refresh").size(24).flex().items_center().justify_center().rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover)).tooltip("Refresh").on_click((_e, cx) => this.refresh(cx))
        .child(this.refreshing ? spinner(t, 13) : svg("mods/atelier/refresh.svg").size(13).text_color(t.muted)))
      .child(div().id("add-server").size(24).flex().items_center().justify_center().rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover)).tooltip("Add a server").on_click(() => this.serverDialog())
        .child(svg(icon("plus")).size(14).text_color(t.muted)));
  }

  empty(t) {
    return v_flex().p(16).gap(10)
      .child(div().text_size(12.8).line_height("19px").text_color(t.muted)
        .child("Add an Atelier server to see its sandboxes here, spawn new ones and open them as Herdr machines."))
      .child(h_flex().child(button(t, "empty-add", "Add a server", () => this.serverDialog(), { kind: "primary" })));
  }

  serverSection(t, server, attached) {
    const entry = this.data[server.name] ?? {};
    const host = server.url.replace(/^https?:\/\//, "");
    const rows = entry.signIn ? [] : entry.sandboxes ? sortSandboxes(entry.sandboxes) : null;
    const now = Date.now();
    return v_flex().flex_none()
      .child(h_flex().id(`srv-${server.name}`).h(34).px(12).gap(8).items_center().bg(t.chrome)
        .child(svg(icon("server")).size(13).text_color(t.muted))
        .child(div().flex_none().text_size(12.5).font_semibold().text_color(t.foreground).child(server.name))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(host))
        .child(button(t, `spawn-${server.name}`, "Spawn", () => this.spawnDialog(server), { small: true }))
        .child(div().id(`edit-${server.name}`).size(22).flex().items_center().justify_center().rounded(5).cursor_pointer()
          .hover((s) => s.bg(t.hover)).tooltip("Edit this server").on_click(() => this.serverDialog(server.name))
          .child(svg(icon("settings")).size(13).text_color(t.muted))))
      .when(Boolean(entry.error), (el) => el.child(h_flex().px(12).py(8).gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(12).line_height("17px").text_color(t.blocked).child(entry.error))
        .when(Boolean(entry.signIn), (el) => el.child(button(t, `signin-${server.name}`, "Sign in", () => this.serverDialog(server.name, { signIn: true }), { small: true, kind: "primary" })))))
      .when(Boolean(!entry.error && entry.check?.problem), (el) => el.child(this.sshWarning(t, server, entry)))
      .when(rows === null && !entry.error, (el) => el.child(h_flex().px(12).py(10).gap(8).items_center().text_size(12).text_color(t.dim).child(spinner(t)).child("Loading")))
      .when(rows?.length === 0 && !entry.error, (el) => el.child(div().px(12).py(10).text_size(12).text_color(t.dim).child(this.mine ? "No sandboxes of yours" : "No sandboxes")))
      .children((rows ?? []).map((sb) => this.row(t, server, sandboxView(sb, now), attached[`${server.name}/${sb.id}`])));
  }

  sshWarning(t, server, entry) {
    const { problem, status } = entry.check;
    const fix = problem.fix === "register" ? "Add this computer's key" : problem.fix === "setup" ? "Set up ssh" : null;
    const what = problem.fix === "register"
      ? `Adds the public half of ${status.keyPath} to your SSH keys on ${server.name}.`
      : `Writes ~/.ssh/${server.alias}/ (a key unless one is there, the gateway's host key, a Host ${server.alias} block), puts its Include line at the top of ~/.ssh/config, and adds the key to your SSH keys on ${server.name}.`;
    return v_flex().mx(12).my(6).p(10).gap(8).rounded(8).bg(t.blocked + "14").border_1().border_color(t.blocked + "40")
      .child(div().text_size(11.5).line_height("16px").text_color(t.muted).child(`${problem.text}${problem.fix ? " Open needs it." : ""}`))
      .when(Boolean(entry.fixError), (el) => el.child(div().text_size(11.5).line_height("16px").text_color(t.blocked).child(entry.fixError)))
      .when(Boolean(fix), (el) => el.child(h_flex().gap(8).items_center()
        .child(div().id(`fix-${server.name}`).tooltip(what).child(button(t, `fix-btn-${server.name}`, fix, (_e, cx) => this.fixSsh(cx, server), { small: true, disabled: Boolean(entry.fixing) })))
        .when(Boolean(entry.fixing), (el) => el.child(spinner(t)))));
  }

  row(t, server, sb, machine) {
    const key = `${server.name}/${sb.id}`;
    const busy = this.busy[key], error = this.errors[key];
    const open = this.expanded === key;
    const agent = machine ? machineSpaces(spaces(), machine.name) : null;
    const repo = sb.repos[0];
    const sub = [
      repo ? `${repo.owner}/${repo.name}${repo.branch ? ` · ${repo.branch}` : ""}` : null,
      sb.status === "running" ? (sb.pausesIn !== null ? `pauses in ${duration(sb.pausesIn)}` : null) : sb.status,
      !this.mine && sb.owner ? sb.owner : null,
    ].filter(Boolean).join(" · ");
    let right = null;
    if (busy) right = h_flex().gap(6).items_center().text_size(11.5).text_color(t.muted).child(spinner(t)).child(busy);
    else if (machine && machine.state && machine.state !== "connected") right = div().text_size(11.5).text_color(t.dim).child(machine.state.replace(/_/g, " "));
    else if (agent?.status) right = h_flex().gap(5).items_center().text_size(11.5).text_color(t.muted)
      .child(div().size(7).rounded(4).bg(t[agent.status])).child(AGENT_LABEL[agent.status]);
    else if (machine) right = div().text_size(11.5).text_color(t.dim).child(agent?.spaces.length ? "open" : "attached");
    return v_flex().flex_none()
      .child(h_flex().id(`row-${key}`).min_h(44).px(12).py(6).gap(10).items_center().cursor_pointer()
        .bg(open ? t.selected : t.surface).hover((s) => s.bg(open ? t.selected : t.hover))
        .tooltip(machine ? `${sb.id} · Herdr machine ${machine.name}` : sb.id)
        .on_click((e, cx) => {
          if (e.click_count >= 2 && !busy && sb.status !== "creating") return this.open(cx, server, sb, machine);
          this.expanded = open ? null : key;
          cx.notify();
        })
        .child(div().size(8).flex_none().rounded(4).bg(statusColor(t, sb.status)))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().text_size(12.8).text_color(t.foreground).child(sb.name ?? sb.id))
          .when(Boolean(sub), (el) => el.child(div().truncate().text_size(11.5).text_color(t.dim).child(sub))))
        .when(Boolean(right), (el) => el.child(right)))
      .when(Boolean(error), (el) => el.child(div().px(30).pb(6).text_size(11.5).line_height("16px").text_color(t.blocked).child(error)))
      .when(open, (el) => el.child(this.actions(t, server, sb, machine, key, Boolean(busy))));
  }

  actions(t, server, sb, machine, key, busy) {
    const b = (id, text, click, opts = {}) => button(t, `${id}-${key}`, text, click, { small: true, disabled: busy, ...opts });
    const running = sb.status === "running", creating = sb.status === "creating";
    const confirming = this.confirm?.key === key;
    const ssh = `ssh ${sshTarget(server.alias, sb.id)}`;
    return h_flex().px(30).pb(8).pt(2).gap(6).flex_wrap().bg(t.selected)
      .when(!creating, (el) => el.child(b("open", "Open", (_e, cx) => this.open(cx, server, sb, machine), { kind: "primary" })))
      .when(running, (el) => el.child(b("pause", "Pause", (_e, cx) => this.pause(cx, server, sb, machine))))
      .when(Boolean(machine), (el) => el.child(b("detach", "Detach", (_e, cx) => this.act(cx, server, sb, "Detaching", () => detach(machine.name)))))
      .child(b("ssh", this.copied === key ? "Copied" : "Copy ssh", (_e, cx) => { cx.write_to_clipboard(ssh); this.copied = key; cx.notify(); }))
      .child(b("console", "Console", (_e, cx) => this.openConsole(cx, server, sb)))
      .child(b("destroy", confirming ? "Destroy it?" : "Destroy", (_e, cx) => this.destroy(cx, server, sb, machine), { kind: "danger" }));
  }

  render() {
    const t = theme();
    const list = servers();
    const attached = attachments(this.machines, list);
    return v_flex().id("atelier").size_full().min_h(0).bg(t.surface).text_color(t.foreground)
      .child(this.header(t))
      .child(v_flex().id("atelier-list").flex_1().min_h(0).overflow_y_scrollbar()
        .when(list.length === 0, (el) => el.child(this.empty(t)))
        .children(list.map((s) => this.serverSection(t, s, attached))));
  }
}
