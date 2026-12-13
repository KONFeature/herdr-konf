// What the Steery panel (this repository's `steery` Herdr mod) tells herdr-bridge: which
// Steery sessions on this computer wait on their person. The panel writes
// <app home>/data/steery/needs.json, `{ at, sessions: { <external id>: label } }`, when the
// list changes and at least every 30 seconds. While this pi's session is listed, herdr-bridge
// shows pi as blocked in Herdr, as a question of its own would.

import { homedir } from "node:os";
import { join } from "node:path";

export const NEEDS_POLL_MS = 3000;

/** A list older than this is the panel's last word before Herdr closed: no longer true. */
export const NEEDS_STALE_MS = 90_000;

/** Where the panel writes the list: under Herdr's app home. */
export function needsFile(env: Record<string, string | undefined>, home = homedir()): string {
  return join(env.HERDR_APP_HOME || join(home, ".config", "herdr-app"), "data", "steery", "needs.json");
}

/** What pi shows as blocked for `sessionId` (pi's session id is Steery's external id), or
 *  null: not listed, a stale list, or no list. */
export function needsLabel(text: string | null, sessionId: string | undefined, now: number): string | null {
  if (!text || !sessionId) return null;
  try {
    const list = JSON.parse(text) as { at?: unknown; sessions?: Record<string, unknown> };
    if (typeof list?.at !== "number" || now - list.at > NEEDS_STALE_MS) return null;
    const label = list.sessions?.[sessionId];
    return typeof label === "string" && label.trim() ? `Steery: ${label.trim()}` : null;
  } catch {
    return null;
  }
}
