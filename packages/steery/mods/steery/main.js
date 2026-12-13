// Steery's control panel in Herdr: the requests that wait on you and the workspace's
// sessions, each one opened in Herdr in a click. A layout block, or a dialog.
// `mod.open steery` (the palette, a key) shows or hides the layout's Steery block when the
// layout has one, and opens the panel as a dialog when it doesn't.

import { View, div } from "gpui-kit";
import { checking, closeOverlay, layout, props, run } from "herdr";
import { dockPath, dockToggle } from "./model.js";
import { Panel } from "./panel.js";

export default class Steery extends View {
  init(_props, cx) {
    const p = props() ?? {};
    const dock = p.overlay && !checking() ? dockPath(layout(), "steery") : null;
    if (dock) {
      for (const [command, args] of dockToggle(dock)) run(command, args);
      closeOverlay(p.overlay);
      this.panel = null;
      return;
    }
    this.panel = new Panel(cx);
  }

  render(cx) {
    return this.panel ? this.panel.render(cx) : div();
  }
}
