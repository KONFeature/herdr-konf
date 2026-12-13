// Steery's HTTP API, as the panel uses it, with the panel's own key as the Bearer. The key
// comes from Steery's command line on this computer (`connect`), which runs as this machine,
// so the key is a child of this machine's key and reads what its person reads.

import { exec } from "herdr";
import { cliError, KEY_NAME, parseIssuedKey, SERVER } from "./model.js";
import { credential, setCredential } from "./store.js";

export class ApiError extends Error {
  /** `connect`: making a new key would fix it (no key, or one Steery refused). */
  constructor(status, message, { connect = false } = {}) {
    super(message);
    this.status = status;
    this.connect = connect;
  }
}

/** Steery's own words for a failure: `{error: {shown, message}}`. */
function errorText(status, text) {
  try {
    const e = JSON.parse(text)?.error;
    if (e?.shown || e?.message) return String(e.shown || e.message);
  } catch {}
  return `Steery answered ${status}.`;
}

async function call(method, path, { workspace } = {}) {
  const key = await credential();
  if (!key) throw new ApiError(401, "Not connected to Steery.", { connect: true });
  const headers = { Authorization: `Bearer ${key.secret}`, Accept: "application/json" };
  if (workspace) headers["Steery-Workspace"] = workspace;
  let res;
  try {
    res = await fetch(`${key.server}${path}`, { method, headers });
  } catch (e) {
    throw new ApiError(0, `Can't reach ${key.server.replace(/^https?:\/\//, "")}: ${e?.message ?? e}`);
  }
  const text = await res.text();
  if (res.status === 401) throw new ApiError(401, "Steery refused the panel's key. Connect again.", { connect: true });
  if (!res.ok) throw new ApiError(res.status, errorText(res.status, text));
  return text ? JSON.parse(text) : null;
}

/** `[{ id, name, own, counts }]`: the workspaces the key's person is a member of. */
export const workspaces = () => call("GET", "/v1/workspaces");

/** Steery's default listing: the unparked sessions, and those parked in the last three days. */
export async function sessions(workspace) {
  return (await call("GET", "/v1/sessions?limit=200", { workspace }))?.items ?? [];
}

/** The open requests; the panel shows the ones the person's Inbox shows (`inbox_shows`). */
export async function cards(workspace) {
  return (await call("GET", "/v1/cards?status=open&limit=100", { workspace }))?.items ?? [];
}

/** Makes the panel's key with `steery keys put` and stores it. Rejects when the command is
 *  missing or refuses. */
export async function connect() {
  let result;
  try {
    result = await exec("steery", ["--url", SERVER, "keys", "put", "--name", KEY_NAME], { timeout: 60000 });
  } catch (e) {
    throw new Error(`Can't run steery: ${e?.message ?? e}. Install Steery's command line and run \`steery setup\`.`);
  }
  if (result.code !== 0) throw new Error(cliError(result));
  await setCredential({ server: SERVER, ...parseIssuedKey(result.stdout) });
}

/** Forgets the panel's key. Resolves with the command that revokes it, or null when there
 *  was none. Only a person revokes a key (the key itself gets 403, and the command line asks
 *  its person to sign in first), so the command runs where the person sees it. */
export async function disconnect() {
  const key = await credential();
  await setCredential(null);
  return key ? ["steery", "--url", key.server, "keys", "delete", "--id", key.id] : null;
}
