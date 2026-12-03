// Add or edit a server: its address, an Agent API key, and a short name. Save checks the
// key against the server (`GET /models`), then stores the server in shared state and the
// key in the private key file. Remove forgets the server, its key and the chats Herdr kept
// with it (LibreChat keeps its own copies).

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, props, theme } from "herdr";
import * as api from "./api.js";
import { normalizeUrl, randomId, serverNameError, suggestedName } from "./model.js";
import { key as storedKey, removeServer, saveServer, servers, setKey } from "./store.js";
import { button, label, note, spinner, textField, textState, titleRow } from "./ui.js";

export class ServerDialog {
  constructor(cx) {
    const p = props() ?? {};
    this.editing = p.id ? servers().find((s) => s.id === p.id) ?? null : null;
    const submit = (cx) => this.save(cx);
    this.fields = {
      url: textState(this, "url", { placeholder: "chat.example.com", value: this.editing?.url ?? "", onSubmit: submit }),
      key: textState(this, "key", { placeholder: this.editing ? "Unchanged" : "sk-…", masked: true, onSubmit: submit }),
      name: textState(this, "name", { placeholder: this.editing ? "" : "From the address", value: this.editing?.name ?? "", onSubmit: submit }),
    };
    this.hasKey = undefined; // the edited server has a stored key
    this.busy = null;
    this.error = null;
    this.removing = false;
    if (checking()) return;
    const first = p.focus === "key" || this.editing ? this.fields.key : this.fields.url;
    first.focus();
    cx.timer.after(600, () => first.focus());
    if (this.editing) {
      cx.spawn(async (cx) => {
        this.hasKey = Boolean(await storedKey(this.editing.id));
        cx.notify();
      });
    }
  }

  close() {
    closeOverlay(props().overlay);
  }

  value(key) {
    return this.fields[key].value().trim();
  }

  save(cx) {
    if (this.busy) return;
    const url = normalizeUrl(this.value("url"));
    if (!url) {
      this.error = "Paste the server's address, like chat.example.com";
      return cx.notify();
    }
    const typed = this.value("key");
    if (!typed && !(this.editing && this.hasKey !== false)) {
      this.error = "Paste an Agent API key: in LibreChat, Settings › Data & Privacy › Agent API Keys › Manage › Create API Key.";
      return cx.notify();
    }
    this.error = null;
    this.busy = "Checking the key";
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const id = this.editing?.id ?? randomId();
        await api.agents({ id, url }, typed || null);
        const taken = servers().filter((s) => s.id !== id).map((s) => s.name);
        const name = this.value("name") || suggestedName(url, taken);
        const badName = serverNameError(name);
        if (badName) throw new Error(badName);
        if (typed) await setKey(id, typed);
        saveServer({ id, name, url, rev: Date.now() });
        this.close();
      } catch (e) {
        this.error = e?.message ?? String(e);
      } finally {
        this.busy = null;
        cx.notify();
      }
    });
  }

  remove(cx) {
    if (!this.removing) {
      this.removing = true;
      return cx.notify();
    }
    const id = this.editing.id;
    cx.spawn(async (cx) => {
      await removeServer(id);
      this.close();
      cx.notify();
    });
  }

  render() {
    const t = theme();
    const field = (key, text) => [label(t, text), textField(t, this, key, this.fields[key])];
    return v_flex().id("librechat-server").w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(titleRow(t, this.editing ? `Server ${this.editing.name}` : "Add a LibreChat server", () => this.close()))
      .child(div().pt(6).text_size(12.5).line_height("18px").text_color(t.muted)
        .child("Its agents show in the LibreChat panel, and you chat with them there. Each message goes to LibreChat's Agents API as you."))
      .children(field("url", "Address"))
      .children(field("key", "Agent API key"))
      .child(note(t, "In LibreChat: Settings › Data & Privacy › Agent API Keys › Manage › Create API Key. No such row: your role may not use the Agents API yet."))
      .children(field("name", "Name here"))
      .child(note(t, "Short, to tell your servers apart."))
      .when(Boolean(this.error), (el) => el.child(note(t, this.error, t.blocked)))
      .child(div().pt(8).text_size(11.5).line_height("16px").text_color(t.dim)
        .child("The key stays in Herdr's data folder, readable only by you. It acts as you: anything you can do with an agent, it can."))
      .child(h_flex().pt(16).gap(8).items_center()
        .when(Boolean(this.editing), (el) => el.child(button(t, "remove", this.removing ? "Remove it and its chats here?" : "Remove", (_e, cx) => this.remove(cx), { kind: "danger" })))
        .child(div().flex_1())
        .when(Boolean(this.busy), (el) => el.child(h_flex().gap(6).items_center().text_size(12).text_color(t.muted).child(spinner(t)).child(this.busy)))
        .child(button(t, "cancel", "Cancel", () => this.close()))
        .child(button(t, "save", "Save", (_e, cx) => this.save(cx), { kind: "primary", disabled: Boolean(this.busy) })));
  }
}
