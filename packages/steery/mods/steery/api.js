// Steery's HTTP API, as the panel uses it, with the panel's own key as the Bearer. The key
// comes from Steery's command line on this computer (`connect`), which runs as this machine,
// so the key is a child of this machine's key and reads what its person reads. What only the
// person does (send words, snooze) Steery refuses to any key outside a session it started:
// that goes with the person's own sign-in, which `steery login` makes (`asPerson`).

import * as fs from "fs/promises";
import { exec, home } from "herdr";
import { cliError, KEY_NAME, parseIssuedKey, personToken, SERVER, signInOf } from "./model.js";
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

/** `bearer`: `{ server, secret }` other than the panel's key (the person's sign-in). */
async function call(method, path, { workspace, body = null, bearer = null } = {}) {
  const key = bearer ?? await credential();
  if (!key) throw new ApiError(401, "Not connected to Steery.", { connect: true });
  const headers = { Authorization: `Bearer ${key.secret}`, Accept: "application/json" };
  if (workspace) headers["Steery-Workspace"] = workspace;
  if (body) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(`${key.server}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch (e) {
    throw new ApiError(0, `Can't reach ${key.server.replace(/^https?:\/\//, "")}: ${e?.message ?? e}`);
  }
  const text = await res.text();
  if (res.status === 401) throw new ApiError(401, "Steery refused the panel's key. Connect again.", { connect: !bearer });
  if (!res.ok) throw new ApiError(res.status, errorText(res.status, text));
  return text ? JSON.parse(text) : null;
}

/** `[{ id, name, own, counts }]`: the workspaces the key's person is a member of. */
export const workspaces = () => call("GET", "/v1/workspaces");

/** Steery's default listing: the unparked sessions, and those parked in the last three days. */
export async function sessions(workspace) {
  return (await call("GET", "/v1/sessions?limit=200", { workspace }))?.items ?? [];
}

/** The rows of these sessions, read again (Steery named them as moved). An id with no row
 *  is gone. */
export async function sessionsById(workspace, ids) {
  const q = ids.slice(0, 200).map((id) => `ids=${encodeURIComponent(id)}`).join("&");
  return (await call("GET", `/v1/sessions?limit=200&${q}`, { workspace }))?.items ?? [];
}

/** One session whole, with its conversation (`typed`, `replies`) and timeline (`progress`). */
export const session = (workspace, id) => call("GET", `/v1/sessions/get?id=${encodeURIComponent(id)}`, { workspace });

/** The open requests; the panel shows the ones the person's Inbox shows (`inbox_shows`). */
export async function cards(workspace) {
  return (await call("GET", "/v1/cards?status=open&limit=100", { workspace }))?.items ?? [];
}

/** The workspace's tags (`{id, name, color}`): they name the workstreams. */
export async function tags(workspace) {
  const r = await call("GET", "/v1/tags", { workspace });
  return Array.isArray(r) ? r : r?.items ?? [];
}

/** Time and tokens since `from`, as one total. */
export const usage = (workspace, from) => call("GET", `/v1/usage?lean=true&from=${encodeURIComponent(from)}`, { workspace });

// ── as the person ──────────────────────────────────────────────────────────

/** Steery asks for the person's sign-in on this computer: `signIn` `{ code, url, expires_at }`
 *  when `steery login` started one, else null (a sign-in to start). */
export class SignInNeeded extends Error {
  constructor(signIn = null) {
    super("Sign in to Steery.");
    this.signIn = signIn;
  }
}

const steery = async (args, timeout) => {
  try {
    return await exec("steery", ["--url", (await credential())?.server ?? SERVER, ...args], { timeout });
  } catch (e) {
    throw new Error(`Can't run steery: ${e?.message ?? e}`);
  }
};

/** Makes one of `personRequests` with the person's own sign-in (`steery login`'s, which lasts
 *  10 minutes), and resolves with Steery's answer. Rejects with SignInNeeded without one. */
export async function asPerson(workspace, [method, path, body]) {
  const server = (await credential())?.server ?? SERVER;
  const token = personToken(await fs.readFile(`${home()}/.config/steery/bearer.json`, "utf8").catch(() => null), server);
  if (!token) throw new SignInNeeded();
  try {
    return await call(method, path, { workspace, body, bearer: { server, secret: token } });
  } catch (e) {
    if (e?.status === 401) throw new SignInNeeded();
    throw e;
  }
}

/** Starts the person's sign-in, or continues the one under way, and waits up to `secs` for its
 *  approval: `{ done }`, with the `signIn` Steery asks for when it is not done. */
export async function signIn(secs = 0) {
  const r = await steery(["login", "--no-browser", "--wait-secs", String(secs)], (secs + 20) * 1000);
  if (r.code === 0) return { done: true, signIn: null };
  const asked = signInOf(r);
  if (!asked) throw new Error(cliError(r));
  return { done: false, signIn: asked };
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
