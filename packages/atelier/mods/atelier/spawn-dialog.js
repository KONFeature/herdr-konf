// Spawn a sandbox from one of your GitHub repos, as the console's repo card does: the
// server boots a prebuild of the branch (or of the repo, switched to the branch) when
// it has one, else clones the repo at boot and runs its detected setup. Once it runs,
// it is opened as a Herdr machine.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import * as api from "./api.js";
import { attach, openSpace } from "./machines.js";
import { defaultOrgId, filterRepos, lastLine, sandboxView, spawnRequest } from "./model.js";
import { servers } from "./store.js";
import { button, icon, label, note, spinner, textField, textState, titleRow } from "./ui.js";

const wait = (cx, ms) => new Promise((resolve) => cx.timer.after(ms, () => resolve()));

export class SpawnDialog {
  constructor(cx) {
    const p = props() ?? {};
    this.server = servers().find((s) => s.name === p.server) ?? servers()[0] ?? null;
    this.repos = null; // the server's answer: { connected, repos }
    this.error = null;
    this.picked = null; // a repo
    this.detail = null; // its branches and detected setup
    this.query = "";
    this.fields = {
      query: textState(this, "query", {
        placeholder: "Search your repositories",
        onChange: (v) => { this.query = v; },
        onSubmit: (cx) => { const first = this.matches()[0]; if (first) this.pick(cx, first); },
      }),
      branch: textState(this, "branch", { placeholder: "Default branch", onSubmit: (cx) => this.spawn(cx) }),
      name: textState(this, "name", { placeholder: "Optional", onSubmit: (cx) => this.spawn(cx) }),
    };
    this.phase = "form"; // form | creating | booting | connecting | opening
    this.progress = null;
    this.sandboxId = null;
    this.fields.query.focus();
    cx.timer.after(600, () => { if (!this.picked) this.fields.query.focus(); });
    if (this.server) this.loadRepos(cx);
  }

  close() {
    closeOverlay(props().overlay);
  }

  loadRepos(cx) {
    this.repos = null;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        this.repos = await api.repos(this.server);
      } catch (e) {
        this.error = e?.message ?? String(e);
      }
      cx.notify();
    });
  }

  matches() {
    return filterRepos(this.repos?.repos ?? [], this.query, 40);
  }

  pick(cx, repo) {
    this.picked = repo;
    this.detail = null;
    this.fields.branch.set_value("");
    this.fields.branch.focus();
    cx.notify();
    cx.spawn(async (cx) => {
      const [owner, name] = repo.fullName.split("/");
      this.detail = await api.inspect(this.server, owner, name).catch(() => ({ branches: [], suggestedBuild: [] }));
      cx.notify();
    });
  }

  spawn(cx) {
    if (!this.picked || this.phase !== "form") return;
    const server = this.server, repo = this.picked;
    const branch = this.fields.branch.value().trim() || repo.defaultBranch;
    this.phase = "creating";
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const [image, orgs] = await Promise.all([api.defaultImage(server), api.organizations(server).catch(() => [])]);
        const request = spawnRequest({ repo, branch, name: this.fields.name.value(), image, setup: this.detail?.suggestedBuild, orgId: defaultOrgId(orgs) });
        const job = await api.create(server, request);
        this.sandboxId = job?.metadata?.sandboxId ?? null;
        if (!this.sandboxId) throw new Error("The server took the spawn but named no sandbox");
        this.phase = "booting";
        cx.notify();
        let sb = null;
        for (;;) {
          await wait(cx, 3000);
          const logs = await api.jobLogs(server, job.id).catch(() => null);
          if (logs) this.progress = lastLine(logs.log) ?? logs.status;
          if (logs?.status === "failed" || logs?.status === "canceled") throw new Error(`The spawn ${logs.status}${this.progress ? `: ${this.progress}` : ""}`);
          sb = await api.sandbox(server, this.sandboxId).catch(() => null);
          cx.notify();
          if (sb?.status === "running") break;
          if (sb?.status === "error") throw new Error("The sandbox failed to boot; the console's page for it says why");
        }
        this.phase = "connecting";
        cx.notify();
        const machine = await attach(server, this.sandboxId);
        this.phase = "opening";
        cx.notify();
        await openSpace(cx, machine, sandboxView(sb).folder);
        this.close();
      } catch (e) {
        this.error = e?.message ?? String(e);
        // Before the sandbox exists the form can try again; after, the panel has it.
        this.phase = this.sandboxId ? "failed" : "form";
      }
      cx.notify();
    });
  }

  serverPicker(t) {
    const list = servers();
    if (list.length < 2) return null;
    return h_flex().pt(12).gap(6).flex_wrap().children(list.map((s) => div().id(`pick-${s.name}`).px(10).h(26).flex().items_center()
      .rounded(6).text_size(12).cursor_pointer().border_1().border_color(s.name === this.server?.name ? t.accent : t.input)
      .bg(s.name === this.server?.name ? t.selected : t.raised).text_color(t.foreground).hover((x) => x.bg(t.hover))
      .on_click((_e, cx) => { if (this.phase !== "form" || s.name === this.server?.name) return; this.server = s; this.picked = null; this.loadRepos(cx); cx.notify(); })
      .child(s.name)));
  }

  repoList(t) {
    if (this.repos === null) {
      return h_flex().py(10).gap(8).items_center().text_size(12).text_color(t.dim)
        .child(this.error ? div().text_color(t.blocked).child(this.error) : spinner(t)).when(!this.error, (el) => el.child("Loading your repositories"));
    }
    if (this.repos.connected === false) return note(t, "This server has no GitHub account of yours: connect it in the console first.", t.blocked);
    const list = this.matches();
    return v_flex().id("repos").mt(6).flex_1().min_h(120).overflow_y_scrollbar().rounded(8).border_1().border_color(t.border)
      .when(list.length === 0, (el) => el.child(div().p(10).text_size(12).text_color(t.dim).child("No repository matches")))
      .children(list.map((r) => h_flex().id(`repo-${r.fullName}`).flex_none().h(32).px(10).gap(8).items_center().cursor_pointer()
        .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.pick(cx, r))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(r.fullName))
        .when(Boolean(r.private), (el) => el.child(div().text_size(11).text_color(t.dim).child("private")))));
  }

  pickedForm(t) {
    const r = this.picked;
    const typed = this.fields.branch.value().trim().toLowerCase();
    const branches = (this.detail?.branches ?? []).filter((b) => b.toLowerCase().includes(typed) && b.toLowerCase() !== typed).slice(0, 8);
    const setup = this.detail?.suggestedBuild ?? [];
    return v_flex()
      .child(h_flex().mt(12).p(10).gap(8).items_center().rounded(8).bg(t.raised).border_1().border_color(t.border)
        .child(svg(icon("git-branch")).size(14).text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().text_size(12.8).text_color(t.foreground).child(r.fullName))
        .when(this.phase === "form", (el) => el.child(button(t, "change", "Change", (_e, cx) => { this.picked = null; this.fields.query.focus(); cx.notify(); }, { small: true }))))
      .child(label(t, `Branch (default: ${r.defaultBranch})`))
      .child(textField(t, this, "branch", this.fields.branch))
      .when(branches.length > 0 && this.phase === "form", (el) => el.child(h_flex().pt(6).gap(5).flex_wrap().children(branches.map((b) =>
        div().id(`br-${b}`).px(8).h(22).flex().items_center().rounded(5).text_size(11.5).bg(t.raised).text_color(t.muted)
          .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.fields.branch.set_value(b); cx.notify(); }).child(b)))))
      .child(label(t, "Name"))
      .child(textField(t, this, "name", this.fields.name))
      .child(note(t, setup.length
        ? `A prebuild of the branch boots when there is one; else the repo is cloned at boot and \`${setup.join(" && ")}\` runs in it.`
        : "A prebuild of the branch boots when there is one; else the repo is cloned at boot."));
  }

  progressView(t) {
    const steps = { creating: "Asking the server", booting: "Booting the sandbox", connecting: "Connecting Herdr", opening: "Opening a space", failed: "Stopped" };
    return v_flex().mt(14).p(12).gap(6).rounded(8).bg(t.raised).border_1().border_color(t.border)
      .child(h_flex().gap(8).items_center()
        .when(this.phase !== "failed", (el) => el.child(spinner(t, 13)))
        .child(div().text_size(12.8).text_color(t.foreground).child(steps[this.phase] ?? "")))
      .when(Boolean(this.sandboxId), (el) => el.child(div().text_size(11.5).text_color(t.dim).child(`Sandbox ${this.sandboxId}`)))
      .when(Boolean(this.progress) && this.phase === "booting", (el) => el.child(div().truncate().text_size(11.5).text_color(t.muted).child(this.progress)))
      .when(this.phase !== "failed", (el) => el.child(div().text_size(11.5).text_color(t.dim)
        .child("Closing this leaves it booting; it shows in the Atelier panel.")));
  }

  render() {
    const t = theme();
    if (!this.server) {
      return v_flex().w_full().p(18).bg(t.popover).child(titleRow(t, "Spawn a sandbox", () => this.close()))
        .child(note(t, "Add an Atelier server first (the + in the Atelier panel)."));
    }
    const form = this.phase === "form";
    return v_flex().id("atelier-spawn").size_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(titleRow(t, `Spawn on ${this.server.name}`, () => this.close()))
      .child(this.serverPicker(t) ?? div())
      .when(!this.picked, (el) => el.child(label(t, "Repository")).child(textField(t, this, "query", this.fields.query)).child(this.repoList(t)))
      .when(Boolean(this.picked), (el) => el.child(this.pickedForm(t)))
      .when(!form, (el) => el.child(this.progressView(t)))
      .when(Boolean(this.error) && this.repos !== null, (el) => el.child(note(t, this.error, t.blocked)))
      .when(Boolean(this.picked), (el) => el.child(div().flex_1()))
      .child(h_flex().pt(16).gap(8).justify_end()
        .child(button(t, "cancel", form ? "Cancel" : "Close", () => this.close()))
        .when(form, (el) => el.child(button(t, "spawn", "Spawn", (_e, cx) => this.spawn(cx), { kind: "primary", disabled: !this.picked }))));
  }
}
