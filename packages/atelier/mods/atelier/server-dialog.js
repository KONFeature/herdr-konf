// Add or edit a server: a short name, its address, an API key, and the ssh Host that
// reaches its gateway. Saving checks the key (it reads the gateway's address) and
// whether `ssh -G <alias>` resolves to that address.

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { closeOverlay, props, theme } from "herdr";
import * as api from "./api.js";
import { detach, listMachines, resolveAlias } from "./machines.js";
import { aliasError, normalizeUrl, parseTarget, serverNameError, sshMatches, suggestedAlias } from "./model.js";
import { removeServer, saveServer, servers, writeTokens } from "./store.js";
import { button, label, note, spinner, textField, textState, titleRow } from "./ui.js";

export class ServerDialog {
  constructor(cx) {
    const p = props() ?? {};
    this.editing = p.name ? servers().find((s) => s.name === p.name) ?? null : null;
    const submit = (cx) => this.save(cx);
    this.fields = {
      name: textState(this, "name", { placeholder: "work", value: this.editing?.name ?? "", onSubmit: submit }),
      url: textState(this, "url", { placeholder: "atelier.example.com", value: this.editing?.url ?? "", onSubmit: submit }),
      token: textState(this, "token", { placeholder: this.editing ? "Unchanged" : "atl_…", masked: true, onSubmit: submit }),
      alias: textState(this, "alias", { placeholder: "From the server, else atelier-<name>", value: this.editing?.alias ?? "", onSubmit: submit }),
    };
    this.busy = false;
    this.error = null;
    this.warning = null; // the ssh check failed: a second Save keeps it anyway
    this.removing = false;
    const first = this.editing ? this.fields.token : this.fields.name;
    first.focus();
    cx.timer.after(600, () => first.focus());
  }

  close() {
    closeOverlay(props().overlay);
  }

  value(key) {
    return this.fields[key].value().trim();
  }

  save(cx) {
    if (this.busy) return;
    const name = this.value("name"), url = normalizeUrl(this.value("url")), typed = this.value("token");
    const taken = servers().map((s) => s.name).filter((n) => n !== this.editing?.name);
    this.error = serverNameError(name, taken)
      ?? (url ? null : "Paste the server's address, like https://atelier.example.com")
      ?? (typed || this.editing ? null : "Paste an API key: the console's Settings › API Keys makes one");
    if (this.error) return cx.notify();
    const proceed = Boolean(this.warning);
    this.busy = true;
    this.warning = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const connection = await api.connection(typed ? { url, token: typed } : { ...this.editing, url });
        const alias = this.value("alias") || suggestedAlias(connection, name);
        this.fields.alias.set_value(alias);
        const bad = aliasError(alias);
        if (bad) throw new Error(bad);
        const resolved = await resolveAlias(alias).catch(() => null);
        if (!proceed && !sshMatches(resolved, connection)) {
          const where = connection?.host ? `${connection.host}:${connection.port}` : "the gateway";
          this.warning = `ssh ${alias} goes to ${resolved?.hostname ?? "?"}:${resolved?.port ?? "?"}, not ${where}. `
            + "Run the console's Settings › SSH keys setup"
            + (connection?.alias ? "" : ` and name the Host ${alias} (servers before the alias setting write Host atelier)`)
            + ". Save again to keep it as it is: listing works, Open needs ssh.";
          return;
        }
        saveServer({ name, url, alias }, this.editing?.name);
        await writeTokens(name, typed || null, this.editing?.name ?? name);
        this.close();
      } catch (e) {
        this.error = e?.message ?? String(e);
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }

  /** Forgets the server and its token, and detaches its sandboxes from Herdr. */
  remove(cx) {
    if (!this.removing) {
      this.removing = true;
      return cx.notify();
    }
    const server = this.editing;
    cx.spawn(async (cx) => {
      const machines = await listMachines().catch(() => []);
      for (const m of machines) if (parseTarget(m.target)?.alias === server.alias) await detach(m.name).catch(() => null);
      await removeServer(server.name);
      this.close();
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const field = (key, text) => [label(t, text), textField(t, this, key, this.fields[key])];
    return v_flex().id("atelier-server").w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(titleRow(t, this.editing ? `Server ${this.editing.name}` : "Add an Atelier server", () => this.close()))
      .child(div().pt(6).text_size(12.5).line_height("18px").text_color(t.muted)
        .child("Its sandboxes show in the Atelier panel. Open one and it becomes a Herdr machine, reached with ssh through the server's gateway."))
      .children(field("name", "Name here"))
      .child(note(t, "Short: sandboxes become machines named <name>-<sandbox id>."))
      .children(field("url", "Address"))
      .children(field("token", "API key"))
      .child(note(t, "From the console: Settings › API Keys, with the full scope. Kept in Herdr's data folder, readable only by you."))
      .children(field("alias", "ssh Host"))
      .child(note(t, "The Host the console's SSH setup wrote for this server (ssh <sandbox-id>@<Host>)."))
      .when(Boolean(this.error), (el) => el.child(note(t, this.error, t.blocked)))
      .when(Boolean(this.warning), (el) => el.child(note(t, this.warning, t.blocked)))
      .child(h_flex().pt(18).gap(8).items_center()
        .when(Boolean(this.editing), (el) => el.child(button(t, "remove", this.removing ? "Remove it and detach its sandboxes?" : "Remove", (_e, cx) => this.remove(cx), { kind: "danger" })))
        .child(div().flex_1())
        .when(this.busy, (el) => el.child(h_flex().gap(6).items_center().text_size(12).text_color(t.muted).child(spinner(t)).child("Checking")))
        .child(button(t, "cancel", "Cancel", () => this.close()))
        .child(button(t, "save", this.warning ? "Save anyway" : "Save", (_e, cx) => this.save(cx), { kind: "primary", disabled: this.busy })));
  }
}
