// Add or edit a server: its address, a short name, how Herdr signs in (the browser, or an
// API key), and the ssh Host that reaches its gateway. Adding is: paste the address, sign
// in, done; the name and the Host come from the server. Saving stores the server at once
// (closing the dialog cancels its work), then checks that ssh works and offers to set it
// up (or to add this computer's key) when it doesn't.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, props, theme } from "herdr";
import * as api from "./api.js";
import * as auth from "./auth.js";
import { detach, listMachines, resolveAlias } from "./machines.js";
import { aliasError, isOAuth, normalizeUrl, parseTarget, serverNameError, sshMatches, sshProblem, suggestedAlias, suggestedName } from "./model.js";
import { registerKey, setUpSsh, sshStatus } from "./ssh.js";
import { credential, removeServer, saveServer, servers, setCredential } from "./store.js";
import { button, icon, label, note, spinner, textField, textState, titleRow } from "./ui.js";

export class ServerDialog {
  constructor(cx) {
    const p = props() ?? {};
    this.editing = p.name ? servers().find((s) => s.name === p.name) ?? null : null;
    const submit = (cx) => this.save(cx);
    this.fields = {
      url: textState(this, "url", { placeholder: "atelier.example.com", value: this.editing?.url ?? "", onSubmit: submit }),
      name: textState(this, "name", { placeholder: this.editing ? "" : "From the server", value: this.editing?.name ?? "", onSubmit: submit }),
      key: textState(this, "key", { placeholder: this.editing ? "Unchanged" : "atl_…", masked: true, onSubmit: submit }),
      alias: textState(this, "alias", { placeholder: "From the server, else atelier-<name>", value: this.editing?.alias ?? "", onSubmit: submit }),
    };
    this.stored = undefined; // the edited server's credential kind: "oauth" | "key" | null
    this.cred = null; // a sign-in made in this dialog, saved with the server
    this.session = null; // the sign-in under way: { step, link, cancel }
    this.useKey = false;
    this.busy = null; // what Save is doing
    this.error = null;
    this.ssh = null; // { status, problem, server, connection }: ssh doesn't work yet
    this.removing = false;
    this.copied = false;
    if (checking()) return;
    const first = this.editing ? this.fields.alias : this.fields.url;
    first.focus();
    cx.timer.after(600, () => first.focus());
    if (this.editing) {
      cx.spawn(async (cx) => {
        const cred = await credential(this.editing.name);
        this.stored = isOAuth(cred) ? "oauth" : cred ? "key" : null;
        cx.notify();
      });
      if (p.signIn) this.signIn(cx);
    }
  }

  close() {
    this.session?.cancel?.();
    closeOverlay(props().overlay);
  }

  value(key) {
    return this.fields[key].value().trim();
  }

  /** The browser sign-in; saves when it succeeds. */
  signIn(cx) {
    if (this.session || this.busy) return;
    const url = normalizeUrl(this.value("url"));
    if (!url) {
      this.error = "Paste the server's address first, like atelier.example.com";
      return cx.notify();
    }
    this.error = null;
    this.ssh = null;
    this.session = { step: "Starting", onChange: () => cx.notify() };
    cx.notify();
    cx.spawn(async (cx) => {
      const session = this.session;
      session.onChange = () => cx.notify();
      try {
        const cred = await auth.signIn(cx, url, session);
        if (cred) {
          this.cred = cred;
          this.useKey = false;
        }
      } catch (e) {
        this.error = e?.message ?? String(e);
      } finally {
        this.session = null;
        cx.notify();
      }
      if (this.cred) this.save(cx);
    });
  }

  cancelSignIn(cx) {
    this.session?.cancel?.();
    cx.notify();
  }

  /** The credential Save uses: an API key typed here, a sign-in made here, or the stored one. */
  pending() {
    const typed = this.useKey ? this.value("key") : "";
    if (typed) return { credential: typed, fresh: true };
    if (this.cred) return { credential: this.cred, fresh: true };
    // undefined: still reading it, and an edited server has one in all likelihood.
    if (this.editing && this.stored !== null) return { credential: null, fresh: false };
    return null;
  }

  /** The ssh Host: the one typed, else the server's or atelier-<name>, whichever ssh already
   *  takes to the gateway, else the first of them. */
  async pickAlias(connection, name) {
    const typed = this.value("alias");
    if (typed) return typed;
    const candidates = [...new Set([connection?.alias, `atelier-${name}`].filter(Boolean))];
    for (const alias of candidates) {
      if (sshMatches(await resolveAlias(alias).catch(() => null), connection)) return alias;
    }
    return suggestedAlias(connection, name);
  }

  save(cx) {
    if (this.busy || this.session) return;
    const url = normalizeUrl(this.value("url"));
    if (!url) {
      this.error = "Paste the server's address, like atelier.example.com";
      return cx.notify();
    }
    const using = this.pending();
    if (!using) {
      if (this.useKey) {
        this.error = "Paste an API key (the console's Settings › API Keys, full scope), or sign in with the browser";
        return cx.notify();
      }
      return this.signIn(cx);
    }
    this.error = null;
    this.busy = "Checking";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const probe = using.fresh ? { url, credential: using.credential } : { ...this.editing, url };
        const connection = await api.connection(probe);
        const taken = servers().map((s) => s.name).filter((n) => n !== this.editing?.name);
        const name = this.value("name") || suggestedName(connection, url, taken);
        this.fields.name.set_value(name);
        const badName = serverNameError(name, taken);
        if (badName) throw new Error(badName);
        const alias = await this.pickAlias(connection, name);
        this.fields.alias.set_value(alias);
        const badAlias = aliasError(alias);
        if (badAlias) throw new Error(badAlias);
        const previous = this.editing?.name ?? name;
        if (using.fresh) {
          const old = this.editing ? await credential(this.editing.name) : null;
          await setCredential(name, using.credential, previous);
          if (isOAuth(old) && old.refresh !== using.credential?.refresh) auth.revoke(old);
        } else if (previous !== name) {
          await setCredential(name, undefined, previous);
        }
        saveServer({ name, url, alias }, this.editing?.name);
        // From here on it is saved: the panel shows the same ssh warning if this closes.
        this.editing = servers().find((s) => s.name === name) ?? { name, url, alias };
        this.stored = isOAuth(using.credential) ? "oauth" : using.credential ? "key" : this.stored;
        this.cred = null;
        this.fields.key.set_value("");
        this.useKey = false;
        this.busy = "Checking ssh";
        cx.notify();
        const server = { name, url, alias };
        const status = await sshStatus(server, connection);
        const problem = sshProblem(status, server);
        if (problem) {
          this.ssh = { status, problem, server, connection };
          return;
        }
        this.ssh = null;
        this.close();
      } catch (e) {
        this.error = e?.message ?? String(e);
      } finally {
        this.busy = null;
        cx.notify();
      }
    });
  }

  /** Sets ssh up (or adds the key), then saves. */
  fixSsh(cx) {
    if (!this.ssh || this.busy) return;
    const { status, problem, server, connection } = this.ssh;
    this.busy = problem.fix === "register" ? "Adding the key" : "Setting ssh up";
    this.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (problem.fix === "register") await registerKey(server, status.keyPath);
        else await setUpSsh(server, connection);
        this.ssh = null;
        this.busy = null;
        this.save(cx);
      } catch (e) {
        this.error = e?.message ?? String(e);
        this.busy = null;
      }
      cx.notify();
    });
  }

  /** Forgets the server and its credential (ending a browser sign-in on the server too),
   *  and detaches its sandboxes from Herdr. */
  remove(cx) {
    if (!this.removing) {
      this.removing = true;
      return cx.notify();
    }
    const server = this.editing;
    cx.spawn(async (cx) => {
      const machines = await listMachines().catch(() => []);
      for (const m of machines) if (parseTarget(m.target)?.alias === server.alias) await detach(m.name).catch(() => null);
      const cred = await credential(server.name);
      if (isOAuth(cred)) await auth.revoke(cred);
      await removeServer(server.name);
      this.close();
      cx.notify();
    });
  }

  account(t) {
    const s = this.session;
    if (s) {
      return h_flex().gap(8).items_center().flex_wrap()
        .child(h_flex().flex_1().min_w(0).gap(7).items_center().text_size(12.5).text_color(t.muted).child(spinner(t)).child(`${s.step}…`))
        .when(Boolean(s.link), (el) => el.child(button(t, "copy-link", this.copied ? "Copied" : "Copy link", (_e, cx) => {
          cx.write_to_clipboard(s.link);
          this.copied = true;
          cx.notify();
        }, { small: true })))
        .child(button(t, "cancel-signin", "Cancel", (_e, cx) => this.cancelSignIn(cx), { small: true }));
    }
    const signedIn = this.cred || (!this.useKey && this.stored === "oauth");
    const text = this.cred ? "Signed in with the browser" : this.stored === "oauth" ? "Signed in with the browser" : this.stored === "key" ? "With an API key" : this.stored === undefined && this.editing ? "" : "Not signed in";
    return h_flex().gap(8).items_center()
      .child(h_flex().flex_1().min_w(0).gap(7).items_center().text_size(12.5).text_color(signedIn ? t.foreground : t.muted)
        .when(Boolean(signedIn), (el) => el.child(svg(icon("circle-check")).size(14).text_color(t.ansi2)))
        .child(text))
      .child(button(t, "signin", signedIn ? "Sign in again" : "Sign in with the browser", (_e, cx) => this.signIn(cx), { small: true, kind: signedIn ? "plain" : "primary", disabled: Boolean(this.busy) }));
  }

  sshBox(t) {
    const { problem, status, server } = this.ssh;
    const fix = problem.fix === "register" ? "Add this computer's key" : problem.fix === "setup" ? "Set up ssh" : null;
    const what = problem.fix === "register"
      ? `Adds the public half of ${status.keyPath} to your SSH keys on the server.`
      : problem.fix === "setup"
        ? `Writes ~/.ssh/${server.alias}/ (a new key unless one is there, the gateway's host key, a Host ${server.alias} block), puts Include ~/.ssh/${server.alias}/config at the top of ~/.ssh/config, and adds the key to your SSH keys on the server.`
        : null;
    return v_flex().mt(14).p(10).gap(8).rounded(8).bg(t.blocked + "14").border_1().border_color(t.blocked + "40")
      .child(div().text_size(12).line_height("17px").text_color(t.foreground).child(problem.text))
      .when(Boolean(what), (el) => el.child(div().text_size(11.5).line_height("16px").text_color(t.muted).child(what)))
      .child(h_flex().gap(6)
        .when(Boolean(fix), (el) => el.child(button(t, "fix-ssh", fix, (_e, cx) => this.fixSsh(cx), { small: true, kind: "primary", disabled: Boolean(this.busy) })))
        .child(button(t, "later", "Later", () => this.close(), { small: true, disabled: Boolean(this.busy) })));
  }

  render() {
    const t = theme();
    const field = (key, text) => [label(t, text), textField(t, this, key, this.fields[key])];
    const needsSignIn = !this.pending() && !this.useKey;
    return v_flex().id("atelier-server").w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(titleRow(t, this.editing ? `Server ${this.editing.name}` : "Add an Atelier server", () => this.close()))
      .child(div().pt(6).text_size(12.5).line_height("18px").text_color(t.muted)
        .child("Its sandboxes show in the Atelier panel. Open one and it becomes a Herdr machine, reached with ssh through the server's gateway."))
      .children(field("url", "Address"))
      .child(label(t, "Account"))
      .child(this.account(t))
      .child(div().id("use-key").pt(6).text_size(11.5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.useKey = !this.useKey; if (this.useKey) this.fields.key.focus(); cx.notify(); })
        .child(this.useKey ? "Sign in with the browser instead" : "Use an API key instead"))
      .when(this.useKey, (el) => el.children(field("key", "API key"))
        .child(note(t, "From the console: Settings › API Keys, with the full scope. For a server without browser sign-in.")))
      .children(field("name", "Name here"))
      .child(note(t, "Short: sandboxes become machines named <name>-<sandbox id>."))
      .children(field("alias", "ssh Host"))
      .child(note(t, "Open runs ssh <sandbox-id>@<Host> through the server's gateway."))
      .when(Boolean(this.ssh), (el) => el.child(this.sshBox(t)))
      .when(Boolean(this.ssh), (el) => el.child(note(t, `Saved: ${this.ssh.server.name} lists its sandboxes. Open needs ssh.`)))
      .when(Boolean(this.error), (el) => el.child(note(t, this.error, t.blocked)))
      .child(div().pt(5).text_size(11.5).line_height("16px").text_color(t.dim)
        .child("Credentials stay in Herdr's data folder, readable only by you."))
      .child(h_flex().pt(16).gap(8).items_center()
        .when(Boolean(this.editing), (el) => el.child(button(t, "remove", this.removing ? "Remove it and detach its sandboxes?" : "Remove", (_e, cx) => this.remove(cx), { kind: "danger" })))
        .child(div().flex_1())
        .when(Boolean(this.busy), (el) => el.child(h_flex().gap(6).items_center().text_size(12).text_color(t.muted).child(spinner(t)).child(this.busy)))
        .child(button(t, "cancel", "Cancel", () => this.close()))
        .child(button(t, "save", needsSignIn ? "Sign in" : "Save", (_e, cx) => this.save(cx), { kind: "primary", disabled: Boolean(this.busy || this.session) })));
  }
}
