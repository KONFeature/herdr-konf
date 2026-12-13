// Steery's control panel in Herdr: the requests that wait on you and the workspace's
// sessions, each one opened in Herdr in a click. A layout block, or a dialog.
// `mod.open steery` (the palette, a key) shows or hides the layout's Steery block when the
// layout has one, and opens the panel as a dialog when it doesn't. A tab that `props.watch`
// names a session of is that session's Watch tab.

import { View, div } from "gpui-kit";
import { checking, closeOverlay, layout, props, run } from "herdr";
import { dockPath, dockToggle } from "./model.js";
import { Panel } from "./panel.js";
import { Watch } from "./watch.js";

export default class Steery extends View {
  init(_props, cx) {
    const p = props() ?? {};
    if (p.watch) {
      this.view = new Watch(cx, p);
      return;
    }
    const dock = p.overlay && !checking() ? dockPath(layout(), "steery") : null;
    if (dock) {
      for (const [command, args] of dockToggle(dock)) run(command, args);
      closeOverlay(p.overlay);
      this.view = null;
      return;
    }
    this.view = new Panel(cx);
  }

  render(cx) {
    return this.view ? this.view.render(cx) : div();
  }

  async close(cx) {
    await this.view?.close?.(cx);
  }
}
