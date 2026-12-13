// Opening a session from Herdr, for the panel and the Watch tab alike: what Open does
// (`model.openPlan`), doing it, the Watch tab, and Steery's own page.

import { exec, panes, run, spaces, terminals } from "herdr";
import { openPlan, openUrl, parsePgids, runCommand, watchCommand, watchPane } from "./model.js";

/** { pid: process group } of the pids that hold sessions here. */
export async function leaders(pids) {
  if (!pids.length) return {};
  const r = await exec("ps", ["-o", "pid=,pgid=", "-p", pids.join(",")]).catch(() => null);
  return parsePgids(r?.stdout);
}

/** What Open does for `session` now. `here`: this computer's Steery key. */
export const planFor = (session, here, pgids) => openPlan(session, here, terminals(), pgids);

/** Does what `plan` says: show the tab that holds it, resume it in a new tab, copy the command
 *  for another machine, follow its app's link, or, while Steery's own run works in it, show
 *  its Watch tab. Returns what happened: "opened", "copied", "watching" or null. `workspace`:
 *  the session's. */
export function perform(cx, plan, session, workspace) {
  if (!plan) return null;
  if (plan.kind === "focus") run("agent.focus", { terminal: plan.terminal });
  else if (plan.kind === "run") run(...runCommand(plan, session, spaces()));
  else if (plan.kind === "copy") {
    cx.write_to_clipboard(plan.command);
    return "copied";
  } else if (plan.kind === "url") cx.open_url(plan.url);
  else if (plan.kind === "running") {
    watch(session, workspace);
    return "watching";
  } else return null;
  return "opened";
}

/** Shows the session's Watch tab, or opens one. */
export function watch(session, workspace) {
  const pane = watchPane(session, panes(), spaces());
  if (pane) run("pane.focus", { pane });
  else run(...watchCommand(session, spaces(), workspace));
}

/** Opens a Steery address (a session, a request) in the Steery app, or on the web. */
export function openInSteery(cx, server, address) {
  const url = openUrl(server, address);
  if (url) cx.open_url(url);
}
