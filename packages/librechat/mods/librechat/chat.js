// One chat in the panel: the header (back, the agent, new chat, open in LibreChat, delete),
// the messages (yours; the agent's tool calls, thinking, files and Markdown answer), and the
// composer. Sending and following a turn is turns.js's; this draws it and keeps the view at
// the bottom while an answer grows, unless you scrolled up.

import { div, svg } from "gpui-kit";
import { h_flex, ScrollHandle, Textarea, TextareaState, TextView, v_flex } from "gpui-base";
import { agentPage, codeBlock, emptyTurn, enterToSend, running, toolLabel, turnActivity, turnText } from "./model.js";
import { button, icon, iconButton, own, spinner, tile } from "./ui.js";

export class ChatView {
  constructor(panel) {
    this.panel = panel;
    this.composer = null;
    this.chatId = null;
    this.focused = false;
    this.scroll = ScrollHandle.new();
    this.last = 0; // the index of the bottom marker, for scroll_to_item
    this.pin = false; // scroll to the bottom marker on the next drawing
    this.expanded = {}; // tool and thinking rows opened: key → true
    this.drafts = {}; // chat id → what was typed and not sent
    this.copied = null;
    this.confirm = null; // { id, until }: Delete asks once
  }

  /** Shows a chat: its draft back in a fresh composer, the view at the bottom. */
  open(chat, { focus = true } = {}) {
    if (this.composer && this.chatId) this.drafts[this.chatId] = this.composer.value();
    if (this.chatId !== chat.id || !this.composer) {
      this.composer?.release();
      this.composer = TextareaState.new({ placeholder: `Message ${chat.agent.name}…`, value: this.drafts[chat.id] ?? "" });
      this.composer.set_auto_grow(1, 8);
      this.composer.on("change", (_e, cx) => cx.notify());
      this.composer.on("submit", (e, cx) => this.submit(e, cx));
      this.composer.on("focus", (_e, cx) => { this.focused = true; cx.notify(); });
      this.composer.on("blur", (_e, cx) => { this.focused = false; cx.notify(); });
      this.chatId = chat.id;
      this.focused = false;
    }
    this.confirm = null;
    this.toBottom();
    if (focus) this.composer.focus();
  }

  /** Leaves the chat: keeps its draft. */
  leave() {
    if (this.composer && this.chatId) this.drafts[this.chatId] = this.composer.value();
  }

  /** On the next drawing, once the new messages have their place. */
  toBottom() {
    this.pin = true;
  }

  /** Whether the view is (about) at its end, as last laid out. */
  atBottom() {
    const o = this.scroll.offset(), v = this.scroll.viewport_size(), c = this.scroll.content_size();
    return !c.height || o.y + v.height >= c.height - 40;
  }

  submit(e, cx) {
    const chat = this.panel.current();
    if (!chat || running(chat)) return;
    const text = enterToSend(this.composer.value(), e, this.composer.selected_range()?.end ?? null);
    if (text === null) return;
    this.send(cx, chat, text);
  }

  send(cx, chat, text) {
    if (!text || running(chat)) return;
    this.composer.set_value("");
    delete this.drafts[chat.id];
    this.panel.turns.send(cx, chat, text);
    this.toBottom();
    cx.notify();
  }

  confirmExpired() {
    if (this.confirm && Date.now() > this.confirm.until) {
      this.confirm = null;
      return true;
    }
    return false;
  }

  // ── drawing ────────────────────────────────────────────────────────────

  header(t, chat, server) {
    const busy = running(chat);
    const confirming = this.confirm?.id === chat.id;
    const sub = [server?.name ?? "removed server", chat.title].filter(Boolean).join(" · ");
    return h_flex().h(44).px(8).gap(6).items_center().flex_none().border_b(1).border_color(t.border)
      .child(div().relative()
        .child(iconButton(t, "lc-back", icon("chevron-left"), "All chats and agents", (_e, cx) => this.panel.home(cx)))
        .when(this.panel.unread.size > 0, (el) => el.child(div().absolute().top(3).right(3).size(6).rounded(3).bg(t.done))))
      .child(tile(t, chat.agent.name, 24))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13).font_semibold().text_color(t.foreground).child(chat.agent.name))
        .child(div().truncate().text_size(11).text_color(t.dim).child(sub)))
      .child(iconButton(t, "lc-new", icon("square-pen"), `New chat with ${chat.agent.name}`, (_e, cx) => this.panel.startChat(cx, chat.server, chat.agent)))
      .when(Boolean(server), (el) => el.child(iconButton(t, "lc-web", own("external-link"), "Open this agent in LibreChat", (_e, cx) => cx.open_url(agentPage(server.url, chat.agent.id)))))
      .when(chat.messages.length > 0, (el) => el.child(confirming
        ? button(t, "lc-delete", "Delete?", (_e, cx) => this.panel.removeChat(cx, chat.id), { small: true, kind: "danger" })
        : iconButton(t, "lc-delete", own("trash"), busy ? "Stop it first" : "Delete this chat from Herdr (LibreChat keeps its copy)", (_e, cx) => {
          this.confirm = { id: chat.id, until: Date.now() + 4000 };
          cx.notify();
        }, { disabled: busy })));
  }

  intro(t, chat, info) {
    return v_flex().flex_none().pt(24).px(8).gap(10).items_center()
      .child(tile(t, chat.agent.name, 40))
      .child(div().text_size(14).font_semibold().text_color(t.foreground).child(chat.agent.name))
      .when(Boolean(info?.description), (el) => el.child(div().text_size(12).line_height("18px").text_color(t.muted).text_center().child(info.description)))
      .child(div().pt(6).text_size(11.5).line_height("16px").text_color(t.dim).text_center()
        .child("It answers through LibreChat's Agents API, as you, with its tools."));
  }

  userBlock(t, m, i) {
    return v_flex().id(`lc-user-${i}`).flex_none().gap(4)
      .child(div().text_size(11.5).text_color(t.dim).child("You"))
      .child(div().px(10).py(7).rounded(8).bg(t.raised).border_1().border_color(t.border)
        .text_size(12.8).line_height("19px").text_color(t.foreground).child(m.text));
  }

  agentBlock(t, chat, m, i, server) {
    const turn = m.turn ?? emptyTurn();
    const live = turn.status === "running" || turn.status === "starting";
    const text = turnText(turn);
    const gone = /no longer has this conversation/.test(turn.error ?? "");
    return v_flex().id(`lc-agent-${i}`).flex_none().gap(6)
      .child(h_flex().gap(6).items_center()
        .child(tile(t, chat.agent.name, 16))
        .child(div().text_size(11.5).text_color(t.dim).child(chat.agent.name))
        .when(live, (el) => el.child(spinner(t, 11)).child(div().text_size(11.5).text_color(t.muted).child(turn.status === "starting" ? "Sending" : turnActivity(turn)))))
      .children(turn.items.map((item, j) => this.item(t, chat, i, item, j, server)))
      .when(Boolean(turn.error), (el) => el.child(v_flex().gap(6).p(8).rounded(7).bg(`${t.blocked}14`).border_1().border_color(`${t.blocked}40`)
        .child(div().text_size(12).line_height("17px").text_color(t.blocked).child(turn.error))
        .when(gone, (el) => el.child(h_flex().child(button(t, `lc-renew-${i}`, "New chat", (_e, cx) => this.panel.startChat(cx, chat.server, chat.agent), { small: true }))))))
      .when(turn.status === "cancelled", (el) => el.child(div().text_size(11.5).text_color(t.dim).child("Stopped.")))
      .when(turn.status === "completed" && !text && !turn.error, (el) => el.child(div().text_size(11.5).text_color(t.dim).child("No text in the answer.")))
      .when(turn.status === "completed" && Boolean(text), (el) => el.child(h_flex().gap(2)
        .child(h_flex().id(`lc-copy-${i}`).h(22).px(6).gap(5).items_center().rounded(5).cursor_pointer().hover((s) => s.bg(t.hover))
          .text_size(11).text_color(t.dim)
          .on_click((_e, cx) => { cx.write_to_clipboard(text); this.copied = `${chat.id}/${i}`; cx.notify(); })
          .child(svg(own("copy")).size(11).text_color(t.dim))
          .child(this.copied === `${chat.id}/${i}` ? "Copied" : "Copy"))));
  }

  item(t, chat, i, item, j, server) {
    const key = `${chat.id}-${i}-${j}`;
    if (item.kind === "text") {
      if (!item.text) return div();
      return TextView.markdown(`lc-md-${key}`, item.text).selectable(true).text_size(12.8).text_color(t.foreground);
    }
    if (item.kind === "tool") {
      const open = Boolean(this.expanded[key]);
      const { name, group, intent } = toolLabel(item);
      return v_flex().flex_none().rounded(7).border_1().border_color(t.border).bg(t.chrome)
        .child(h_flex().id(`lc-tool-${key}`).min_h(26).px(8).gap(6).items_center().rounded(7).cursor_pointer().hover((s) => s.bg(t.hover))
          .tooltip(item.name)
          .on_click((_e, cx) => { this.expanded[key] = !open; cx.notify(); })
          .child(svg(own("wrench")).size(11).flex_none().text_color(t.muted))
          .child(div().flex_none().text_size(11.5).font_medium().text_color(t.foreground).child(name))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(intent ?? group ?? ""))
          .child(item.done ? svg(icon("check")).size(12).flex_none().text_color(t.ansi2) : spinner(t, 11)))
        .when(open, (el) => el.child(v_flex().px(8).pb(8).gap(4)
          .when(Boolean(item.args), (el) => el.child(div().text_size(10.5).text_color(t.dim).child("Arguments"))
            .child(TextView.markdown(`lc-args-${key}`, codeBlock(item.args)).selectable(true).text_size(11.5)))
          .when(item.output != null, (el) => el.child(div().text_size(10.5).text_color(t.dim).child("Result"))
            .child(TextView.markdown(`lc-out-${key}`, codeBlock(item.output)).selectable(true).text_size(11.5)))));
    }
    if (item.kind === "reasoning") {
      if (!item.text) return div();
      const open = Boolean(this.expanded[key]);
      return v_flex().flex_none()
        .child(h_flex().id(`lc-think-${key}`).h(22).gap(5).items_center().cursor_pointer().text_size(11.5).text_color(t.dim)
          .hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => { this.expanded[key] = !open; cx.notify(); })
          .child(svg(icon(open ? "chevron-down" : "chevron-right")).size(11).text_color(t.dim))
          .child("Thinking"))
        .when(open, (el) => el.child(div().pl(16).child(TextView.markdown(`lc-reason-${key}`, item.text).selectable(true).text_size(11.5).text_color(t.muted))));
    }
    if (item.kind === "file") {
      const url = item.url && server ? (/^https?:/.test(item.url) ? item.url : `${server.url}${item.url.startsWith("/") ? "" : "/"}${item.url}`) : null;
      return h_flex().id(`lc-file-${key}`).flex_none().h(24).px(8).gap(6).items_center().rounded(6).bg(t.chrome).text_size(11.5)
        .text_color(t.foreground)
        .when(Boolean(url), (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).tooltip("Open in the browser (signed in to LibreChat)").on_click((_e, cx) => cx.open_url(url)))
        .child(svg(icon("file-text")).size(12).text_color(t.muted))
        .child(div().truncate().child(item.name));
    }
    return div();
  }

  composerBox(t, chat) {
    const busy = running(chat);
    const last = chat.messages.at(-1);
    const hint = busy ? (last?.turn?.status === "starting" ? "Sending…" : turnActivity(last?.turn)) : "↩ send · ⇧↩ new line";
    const empty = !this.composer.value().trim();
    return v_flex().flex_none().p(10).gap(6).border_t(1).border_color(t.border)
      .child(Textarea.new(this.composer).w_full().min_h(34).px(10).py(7).rounded(8).border_1()
        .border_color(this.focused ? t.accent : t.input).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(hint))
        .child(busy
          ? button(t, "lc-stop", "Stop", () => this.panel.turns.stop(chat), { small: true })
          : button(t, "lc-send", "Send", (_e, cx) => this.send(cx, chat, this.composer.value().trim()), { small: true, kind: "primary", disabled: empty })));
  }

  render(t, chat) {
    const server = this.panel.serverOf(chat);
    // The composer is made in open() (a text state can't be made while drawing).
    const ready = this.chatId === chat.id && Boolean(this.composer);
    const blocks = chat.messages.map((m, i) => (m.role === "user" ? this.userBlock(t, m, i) : this.agentBlock(t, chat, m, i, server)));
    if (!chat.messages.length) blocks.push(this.intro(t, chat, this.panel.agentInfo(chat)));
    blocks.push(div().flex_none().h(1).w_full());
    this.last = blocks.length - 1;
    if (this.pin) {
      this.pin = false;
      this.scroll.scroll_to_item(this.last);
    }
    return v_flex().size_full().min_h(0)
      .child(this.header(t, chat, server))
      .child(v_flex().id("lc-messages").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .px(12).py(12).gap(16).children(blocks))
      .when(ready, (el) => el.child(this.composerBox(t, chat)));
  }
}
