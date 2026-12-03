// Where the mod keeps things. Servers (name, url, ssh alias) are in Herdr's shared
// state, which every copy of the mod (the panel, its dialogs) sees and re-renders on.
// Credentials never go there (shared.json is world-readable): they are in
// <app home>/data/atelier/tokens.json (folder 700, file 600), read on each request.
// A credential is an API key (a string) or a browser sign-in (`{ kind: "oauth", ... }`,
// see model.tokenRecord). Copies write it compare-and-swap, as several may renew it.

import * as fs from "fs/promises";
import { appHome, exec, setShared, shared, writeTextFile } from "herdr";

const SERVERS = "atelier.servers";

/** `[{ name, url, alias }]`, by name. */
export function servers() {
  const list = shared(SERVERS);
  return Array.isArray(list) ? list.filter((s) => s && s.name && s.url) : [];
}

/** Adds or replaces a server; `previous` is its old name when it was renamed. */
export function saveServer(server, previous = server.name) {
  const rest = servers().filter((s) => s.name !== server.name && s.name !== previous);
  setShared(SERVERS, [...rest, server].sort((a, b) => a.name.localeCompare(b.name)));
}

export async function removeServer(name) {
  setShared(SERVERS, servers().filter((s) => s.name !== name));
  await setCredential(name, null);
}

export const dataDir = () => `${appHome()}/data/atelier`;
const tokensFile = () => `${dataDir()}/tokens.json`;

function parse(text) {
  try {
    const all = JSON.parse(text);
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

const readText = () => fs.readFile(tokensFile(), "utf8").catch(() => null);

/** The server's credential (an API key string or an OAuth record), or null. */
export async function credential(name) {
  return parse(await readText())[name] ?? null;
}

/** Makes the folder (700) and the file (600) before a credential is written to them. */
async function makePrivate() {
  const dir = dataDir(), file = tokensFile();
  await fs.mkdir(dir, { recursive: true });
  await exec("sh", ["-c", 'umask 077; [ -e "$1" ] || : > "$1"; chmod 700 "$0"; chmod 600 "$1"', dir, file]).catch(() => null);
}

/** Changes the stored credentials with `change(all)`, retried when another copy wrote
 *  in between. `change` returns false to write nothing. */
async function update(change) {
  await makePrivate();
  for (let attempt = 0; attempt < 6; attempt++) {
    const before = await readText();
    const all = parse(before);
    if (change(all) === false) return;
    try {
      await writeTextFile(tokensFile(), `${JSON.stringify(all, null, 2)}\n`, before);
      await exec("chmod", ["600", tokensFile()]).catch(() => null);
      return;
    } catch (e) {
      if (attempt === 5) throw e;
    }
  }
}

/** Sets a server's credential (null removes it, undefined keeps it); `previous` is its
 *  old name on a rename, which the credential moves from. */
export async function setCredential(name, value, previous = name) {
  await update((all) => {
    const keep = value === undefined ? all[previous] : value;
    if (previous !== name) delete all[previous];
    if (keep) all[name] = keep;
    else delete all[name];
  });
}

/** Stores renewed tokens, unless the stored ones are no longer `from` (another copy renewed
 *  or someone signed in again meanwhile). */
export async function replaceCredential(name, from, next) {
  await update((all) => {
    if (all[name]?.refresh !== from.refresh) return false;
    all[name] = next;
  });
}
