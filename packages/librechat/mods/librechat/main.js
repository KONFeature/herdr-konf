// Chat with the agents of your LibreChat servers, in a side panel. One mod, two views,
// picked by props.view:
//   (none)    the panel: recent chats and every saved server's agents, and a chat when
//             one is open; a layout block, or a dialog
//   "server"  add or edit a server (a dialog the panel opens)
// `mod.open librechat` (the palette, a key) shows or hides the layout's LibreChat block when
// the layout has one, and opens the panel as a dialog when it doesn't.

import { View, div } from "gpui-kit";
import { checking, closeOverlay, layout, props, run } from "herdr";
import { dockPath, dockToggle } from "./model.js";
import { Panel } from "./panel.js";
import { ServerDialog } from "./server-dialog.js";

export default class LibreChat extends View {
  init(_props, cx) {
    const p = props() ?? {};
    const dock = !p.view && p.overlay && !checking() ? dockPath(layout(), "librechat") : null;
    if (dock) {
      for (const [command, args] of dockToggle(dock)) run(command, args);
      closeOverlay(p.overlay);
      this.part = null;
      return;
    }
    this.part = p.view === "server" ? new ServerDialog(cx) : new Panel(cx);
  }

  render(cx) {
    return this.part ? this.part.render(cx) : div();
  }
}
