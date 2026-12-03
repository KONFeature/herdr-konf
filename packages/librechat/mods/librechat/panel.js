// The panel: recent chats, then each saved server's agents. A click on an agent starts a
// chat with it, a click on a chat opens it (chat.js); both stay in the panel. Turns keep
// streaming while you look elsewhere, and one that ends unseen marks its chat, or posts a
// notification when the panel is hidden.

import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, layout, notify, openOverlay, playSound, props, setShared, settings, shared, theme, window } from "herdr";
import * as api from "./api.js";
import { ChatView } from "./chat.js";
import { ago, dockPath, dockShown, newChat, running, sortChats, turnText } from "./model.js";
import { deleteChat, listChats, servers } from "./store.js";
import { Turns } from "./turns.js";
import { button, icon, iconButton, own, spinner, tile } from "./ui.js";

const AGENTS_MS = 10 * 60000; // agents change rarely: reload every 10 minutes while shown
const RECENT = 5;

export class Panel {
  constructor(cx) {
    this.view = null; // the open chat's id, or null for the list
    this.chats = new Map();
    this.agents = {}; // server id → { list, error, status, loading, at, tried }
    this.unread = new Set();
    this.collapsed = new Set(readJson("collapsed", []));
    this.allRecent = false;
    this.loaded = false;
    this.refreshing = false;
    this.wasShown = false;
    this.turns = new Turns(this);
    this.chatView = new ChatView(this);
    for (const s of servers()) {
      const list = readJson(`agents:${s.id}`, null);
      if (Array.isArray(list)) this.agents[s.id] = { list, at: 0 };
    }
    if (checking()) return;
    this.listPanel();
    cx.timer.every(3000, (cx) => this.tick(cx));
    this.tick(cx);
    cx.spawn(async (cx) => {
      const list = await listChats();
      for (const c of list) this.chats.set(c.id, c);
      this.loaded = true;
      cx.notify();
      this.turns.resume(cx, list);
    });
  }

  /** The tab bar remembers each space's side panel among `workspace.panels`: listed there,
   *  LibreChat comes back with its space, as Search does. */
  listPanel() {
    if (props()?.overlay) return;
    const id = dockPath(layout(), "librechat")?.at(-1)?.id;
    const listed = shared("workspace.panels");
    if (id && Array.isArray(listed) && !listed.includes(id)) setShared("workspace.panels", [...listed, id]);
  }

  /** On screen: the window is, and so is the block (or this is a dialog). */
  shown() {
    if (window()?.visible === false) return false;
    return Boolean(props()?.overlay) || dockShown(dockPath(layout(), "librechat"));
  }

  tick(cx) {
    const shown = this.shown();
    if (shown) {
      const stale = servers().some((s) => {
        const a = this.agents[s.id];
        return !a || a.tried !== tryKey(s) || Date.now() - (a.at ?? 0) > (this.wasShown ? AGENTS_MS : AGENTS_MS / 5);
      });
      if (stale) this.refresh(cx);
    }
    if (this.chatView.confirmExpired()) cx.notify();
    this.wasShown = shown;
  }

  refresh(cx) {
    if (this.refreshing) return;
    this.refreshing = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await Promise.all(servers().map((s) => this.loadAgents(s)));
      } finally {
        this.refreshing = false;
        cx.notify();
      }
    });
  }

  async loadAgents(server) {
    const entry = (this.agents[server.id] ??= {});
    entry.tried = tryKey(server);
    entry.loading = true;
    try {
      entry.list = await api.agents(server);
      entry.error = null;
      entry.status = 200;
      localStorage.setItem(`agents:${server.id}`, JSON.stringify(entry.list));
    } catch (e) {
      entry.error = e?.message ?? String(e);
      entry.status = e?.status ?? 0;
    }
    entry.at = Date.now();
    entry.loading = false;
  }

  // ── chats ──────────────────────────────────────────────────────────────

  serverOf(chat) {
    return servers().find((s) => s.id === chat?.server) ?? null;
  }

  agentInfo(chat) {
    return this.agents[chat.server]?.list?.find((a) => a.id === chat.agent.id) ?? null;
  }

  current() {
    return this.view ? this.chats.get(this.view) ?? null : null;
  }

  startChat(cx, serverId, agent) {
    const chat = newChat({ server: serverId, agent });
    this.chats.set(chat.id, chat);
    this.openChat(cx, chat.id);
  }

  openChat(cx, id) {
    const chat = this.chats.get(id);
    if (!chat) return;
    this.chatView.leave();
    this.forgetEmpty(id);
    this.view = id;
    this.unread.delete(id);
    this.chatView.open(chat);
    cx.notify();
  }

  home(cx) {
    this.chatView.leave();
    this.view = null;
    this.forgetEmpty(null);
    cx.notify();
  }

  /** A chat started and left without a message isn't kept. */
  forgetEmpty(keep) {
    for (const [id, c] of this.chats) if (id !== keep && !c.messages.length) this.chats.delete(id);
  }

  removeChat(cx, id) {
    const chat = this.chats.get(id);
    if (!chat || running(chat)) return;
    this.chats.delete(id);
    this.unread.delete(id);
    if (this.view === id) this.view = null;
    cx.spawn(async (cx) => {
      await deleteChat(id);
      cx.notify();
    });
    cx.notify();
  }

  /** From turns.js: a chat's turn moved. Redraws when on screen, keeps the open chat at the
   *  bottom if it was there, and marks (or announces) an answer nobody saw. */
  changed(cx, chat, { done = false } = {}) {
    this.chats.set(chat.id, chat);
    const shown = this.shown();
    const looking = shown && this.view === chat.id;
    if (looking && this.chatView.atBottom()) this.chatView.toBottom();
    if (done && !looking) {
      this.unread.add(chat.id);
      if (!shown) this.announce(chat);
    }
    if (shown) cx.notify();
  }

  announce(chat) {
    const turn = chat.messages.at(-1)?.turn;
    const ok = turn?.status === "completed";
    if (turn?.status === "cancelled") return;
    const text = ok ? turnText(turn).replace(/\s+/g, " ").trim() : turn?.error ?? "";
    notify({
      title: ok ? `${chat.agent.name} answered` : `${chat.agent.name} couldn't answer`,
      body: text.length > 140 ? `${text.slice(0, 139)}…` : text,
      level: ok ? "info" : "warning",
      action: { name: "mod.open", args: { name: "librechat" } },
    });
    if (settings()?.sounds?.enabled !== false) playSound("done");
  }

  // ── dialogs ────────────────────────────────────────────────────────────

  serverDialog(server, { focus } = {}) {
    const p = { view: "server", ...(server ? { id: server.id } : {}), ...(focus ? { focus } : {}) };
    openOverlay({ mod: "librechat", props: p, kind: "dialog", width: 520 });
  }

  toggleServer(cx, id) {
    if (this.collapsed.has(id)) this.collapsed.delete(id);
    else this.collapsed.add(id);
    localStorage.setItem("collapsed", JSON.stringify([...this.collapsed]));
    cx.notify();
  }

  // ── drawing ────────────────────────────────────────────────────────────

  header(t) {
    return h_flex().h(40).px(12).gap(6).items_center().flex_none().border_b(1).border_color(t.border)
      .child(svg(own("message")).size(14).text_color(t.muted))
      .child(div().flex_1().text_size(13).font_semibold().text_color(t.foreground).child("LibreChat"))
      .child(div().id("lc-refresh").size(24).flex().items_center().justify_center().rounded(6).cursor_pointer()
        .hover((s) => s.bg(t.hover)).tooltip("Reload the agents").on_click((_e, cx) => this.refresh(cx))
        .child(this.refreshing ? spinner(t, 13) : svg(own("refresh")).size(13).text_color(t.muted)))
      .child(iconButton(t, "lc-add-server", icon("plus"), "Add a LibreChat server", () => this.serverDialog()));
  }

  empty(t) {
    return v_flex().p(16).gap(10)
      .child(div().text_size(12.8).line_height("19px").text_color(t.muted)
        .child("Add a LibreChat server to chat with its agents here, beside your terminals."))
      .child(div().text_size(11.5).line_height("16px").text_color(t.dim)
        .child("You need its address and an Agent API key: in LibreChat, Settings › Data & Privacy › Agent API Keys."))
      .child(h_flex().child(button(t, "lc-empty-add", "Add a server", () => this.serverDialog(), { kind: "primary" })));
  }

  sectionTitle(t, text) {
    return div().flex_none().px(12).pt(12).pb(4).text_size(11).font_medium().text_color(t.dim).child(text);
  }

  recent(t, list) {
    const chats = sortChats([...this.chats.values()].filter((c) => c.messages.length && list.some((s) => s.id === c.server)));
    if (!chats.length) return null;
    const shownChats = this.allRecent ? chats : chats.slice(0, RECENT);
    const names = Object.fromEntries(list.map((s) => [s.id, s.name]));
    const now = Date.now();
    return v_flex().flex_none().pb(6)
      .child(this.sectionTitle(t, "Recent chats"))
      .children(shownChats.map((c) => this.chatRow(t, c, names[c.server], now)))
      .when(chats.length > RECENT, (el) => el.child(div().id("lc-more").px(12).py(5).text_size(11.5).text_color(t.dim).cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.allRecent = !this.allRecent; cx.notify(); })
        .child(this.allRecent ? "Fewer" : `${chats.length - RECENT} more`)));
  }

  chatRow(t, chat, serverName, now) {
    const busy = running(chat);
    const last = chat.messages.at(-1)?.turn;
    const failed = !busy && last && (last.status === "failed" || last.status === "incomplete");
    const unread = this.unread.has(chat.id);
    const sub = [chat.agent.name, serverName, ago(chat.updated, now)].filter(Boolean).join(" · ");
    return h_flex().id(`lc-chat-${chat.id}`).flex_none().min_h(40).px(12).py(5).gap(10).items_center().cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.openChat(cx, chat.id))
      .child(tile(t, chat.agent.name, 24))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(12.8).text_color(t.foreground).when(unread, (el) => el.font_semibold()).child(chat.title || "New chat"))
        .child(div().truncate().text_size(11.5).text_color(t.dim).child(sub)))
      .when(busy, (el) => el.child(spinner(t, 12)))
      .when(!busy && unread, (el) => el.child(div().size(7).flex_none().rounded(4).bg(failed ? t.blocked : t.done)))
      .when(!busy && !unread && Boolean(failed), (el) => el.child(div().size(7).flex_none().rounded(4).bg(t.blocked)));
  }

  serverSection(t, server) {
    const entry = this.agents[server.id] ?? {};
    const host = server.url.replace(/^https?:\/\//, "");
    const folded = this.collapsed.has(server.id);
    const list = entry.list ?? null;
    return v_flex().flex_none()
      .child(h_flex().id(`lc-srv-${server.id}`).h(34).px(12).gap(8).items_center().bg(t.chrome).cursor_pointer()
        .on_click((_e, cx) => this.toggleServer(cx, server.id))
        .child(svg(icon(folded ? "chevron-right" : "chevron-down")).size(12).text_color(t.dim))
        .child(div().flex_none().text_size(12.5).font_semibold().text_color(t.foreground).child(server.name))
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(host))
        .when(Boolean(entry.loading && !list), (el) => el.child(spinner(t, 12)))
        .child(iconButton(t, `lc-edit-${server.id}`, icon("settings"), "Edit this server", () => this.serverDialog(server), { size: 22 })))
      .when(!folded && Boolean(entry.error), (el) => el.child(h_flex().px(12).py(8).gap(8).items_center()
        .child(div().flex_1().min_w(0).text_size(12).line_height("17px").text_color(t.blocked).child(entry.error))
        .when(entry.status === 401, (el) => el.child(button(t, `lc-key-${server.id}`, "New key", () => this.serverDialog(server, { focus: "key" }), { small: true, kind: "primary" })))))
      .when(!folded && list === null && !entry.error, (el) => el.child(h_flex().px(12).py(10).gap(8).items_center().text_size(12).text_color(t.dim).child(spinner(t)).child("Loading")))
      .when(!folded && list?.length === 0 && !entry.error, (el) => el.child(div().px(12).py(10).text_size(12).line_height("17px").text_color(t.dim)
        .child("No agent this key can call. An agent's owner shares it for Remote Access (the globe in the Agent Builder).")))
      .when(!folded, (el) => el.children((entry.error && entry.status === 401 ? [] : list ?? []).map((a) => this.agentRow(t, server, a))));
  }

  agentRow(t, server, agent) {
    return h_flex().id(`lc-agent-${server.id}-${agent.id}`).flex_none().min_h(40).px(12).py(5).gap(10).items_center().cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .when(Boolean(agent.description), (el) => el.tooltip(agent.description))
      .on_click((_e, cx) => this.startChat(cx, server.id, agent))
      .child(tile(t, agent.name, 24))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(12.8).text_color(t.foreground).child(agent.name))
        .when(Boolean(agent.description), (el) => el.child(div().truncate().text_size(11.5).text_color(t.dim).child(agent.description))));
  }

  render() {
    const t = theme();
    const chat = this.current();
    const root = v_flex().id("librechat").size_full().min_h(0).bg(t.surface).text_color(t.foreground);
    if (chat) return root.child(this.chatView.render(t, chat));
    const list = servers();
    const recent = this.loaded ? this.recent(t, list) : null;
    return root
      .child(this.header(t))
      .child(v_flex().id("lc-list").flex_1().min_h(0).overflow_y_scrollbar()
        .when(list.length === 0, (el) => el.child(this.empty(t)))
        .when(Boolean(recent), (el) => el.child(recent))
        .when(list.length > 0, (el) => el.child(this.sectionTitle(t, "Agents")))
        .children(list.map((s) => this.serverSection(t, s))));
  }
}

/** What a server's agents were loaded with: a new address or key loads them again. */
const tryKey = (s) => `${s.url}|${s.rev ?? 0}`;

function readJson(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "null");
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
