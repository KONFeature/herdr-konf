// Atelier sandboxes in Herdr. One mod, three views, picked by props.view:
//   (none)    the panel: every saved server's sandboxes, as a layout block or a dialog
//   "server"  add or edit a server (a dialog the panel opens)
//   "spawn"   spawn a sandbox from a repo and open it (a dialog the panel opens)
// `mod.open atelier` (the palette, a key) shows or hides the layout's Atelier block when
// the layout has one, and opens the panel as a dialog when it doesn't.

import { View, div } from "gpui-kit";
import { checking, closeOverlay, layout, props, run } from "herdr";
import { dockPath, dockToggle } from "./model.js";
import { Panel } from "./panel.js";
import { ServerDialog } from "./server-dialog.js";
import { SpawnDialog } from "./spawn-dialog.js";

export default class Atelier extends View {
  init(_props, cx) {
    const p = props() ?? {};
    const dock = !p.view && p.overlay && !checking() ? dockPath(layout(), "atelier") : null;
    if (dock) {
      for (const [command, args] of dockToggle(dock)) run(command, args);
      closeOverlay(p.overlay);
      this.part = null;
      return;
    }
    this.part = p.view === "server" ? new ServerDialog(cx) : p.view === "spawn" ? new SpawnDialog(cx) : new Panel(cx);
  }

  render(cx) {
    return this.part ? this.part.render(cx) : div();
  }
}
