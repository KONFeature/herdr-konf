// Small pieces the panel and the dialogs share. Colors come from theme().

import { div, svg } from "gpui-kit";
import { h_flex, Input, InputState } from "gpui-base";

/** Herdr's own icons (shipped with the workspace-chrome mod). */
export const icon = (name) => `mods/workspace-chrome/${name}.svg`;

export const spinner = (t, size = 12) => svg(icon("spinner")).size(size).text_color(t.working).spin(900);

/** The dot before a sandbox. */
export function statusColor(t, status) {
  return { running: t.ansi2, creating: t.working, paused: t.dim, stopped: t.dim, error: t.blocked }[status] ?? t.unknown;
}

/** A button: `kind` is "primary", "danger" or plain. A click on it doesn't reach the row under it. */
export function button(t, id, label, onClick, { kind = "plain", disabled = false, small = false } = {}) {
  const primary = kind === "primary", danger = kind === "danger";
  return h_flex().id(id).h(small ? 24 : 30).px(small ? 9 : 13).flex_none().items_center().justify_center().rounded(small ? 6 : 8)
    .border_1().border_color(primary ? t.solid : danger ? t.blocked : t.input)
    .bg(primary ? t.solid : t.raised)
    .text_color(primary ? t.solid_foreground : danger ? t.blocked : t.foreground)
    .text_size(small ? 11.5 : 12.5).font_medium()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(disabled, (el) => el.opacity(0.45))
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85)).on_click((e, cx) => {
      cx.stop_propagation();
      onClick(e, cx);
    }))
    .child(label);
}

/** A text field's state; `owner.focused` names the field that has the keyboard. */
export function textState(owner, key, { placeholder = "", value = "", masked = false, onChange, onSubmit } = {}) {
  const state = InputState.new({ placeholder, value });
  if (masked) state.set_masked(true);
  state.on("change", (_e, cx) => { onChange?.(state.value(), cx); cx.notify(); });
  state.on("submit", (_e, cx) => onSubmit?.(cx));
  state.on("focus", (_e, cx) => { owner.focused = key; cx.notify(); });
  state.on("blur", (_e, cx) => { if (owner.focused === key) owner.focused = null; cx.notify(); });
  return state;
}

export function textField(t, owner, key, state) {
  return Input.new(state).h(32).px(10).rounded(8).border_1()
    .border_color(owner.focused === key ? t.accent : t.input)
    .bg(t.background).text_size(12.8).text_color(t.foreground);
}

export const label = (t, text) => div().pt(12).pb(5).text_size(11.5).font_medium().text_color(t.dim).child(text);

/** A line of help or an error under a field. */
export const note = (t, text, color) => div().pt(5).text_size(11.5).line_height("16px").text_color(color ?? t.dim).child(text);

/** A dialog's title row, with Esc to close. */
export function titleRow(t, title, onClose) {
  return h_flex().items_center()
    .child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child(title))
    .child(div().id("esc").px(6).py(2).rounded(5).text_size(11).text_color(t.dim).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(() => onClose()).child("Esc"));
}
