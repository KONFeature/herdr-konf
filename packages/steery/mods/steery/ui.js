// Small drawing pieces of the panel. Colors come from theme().

import { svg } from "gpui-kit";
import { h_flex } from "gpui-base";

/** Herdr's own icons (shipped with the workspace-chrome mod). */
export const icon = (name) => `mods/workspace-chrome/${name}.svg`;

export const spinner = (t, size = 12) => svg(icon("spinner")).size(size).text_color(t.working).spin(900);

/** A button: `kind` is "primary" or plain. A click on it doesn't reach the row under it. */
export function button(t, id, label, onClick, { kind = "plain", disabled = false, tooltip = null } = {}) {
  const primary = kind === "primary";
  return h_flex().id(id).h(24).px(9).flex_none().items_center().justify_center().rounded(6)
    .border_1().border_color(primary ? t.solid : t.input)
    .bg(primary ? t.solid : t.raised)
    .text_color(primary ? t.solid_foreground : t.foreground)
    .text_size(11.5).font_medium()
    .when(Boolean(tooltip), (el) => el.tooltip(tooltip))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .when(disabled, (el) => el.opacity(0.45))
    .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.85)).on_click((e, cx) => {
      cx.stop_propagation();
      onClick(e, cx);
    }))
    .child(label);
}

/** A square icon button for the header. */
export function iconButton(t, id, path, tooltip, onClick) {
  return h_flex().id(id).size(24).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
    .hover((s) => s.bg(t.hover)).tooltip(tooltip).on_click(onClick)
    .child(svg(path).size(13).text_color(t.muted));
}
