// Where the mod keeps things. Servers (name, url, ssh alias) are in Herdr's shared
// state, which every copy of the mod (the panel, its dialogs) sees and re-renders on.
// Tokens never go there (shared.json is world-readable): they are in
// <app home>/data/atelier/tokens.json, mode 600, read on each request.

import * as fs from "fs/promises";
import { appHome, exec, setShared, shared } from "herdr";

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
  await writeTokens(name, null);
}

const tokensDir = () => `${appHome()}/data/atelier`;
const tokensFile = () => `${tokensDir()}/tokens.json`;

async function readTokens() {
  try {
    const all = JSON.parse(await fs.readFile(tokensFile(), "utf8"));
    return all && typeof all === "object" ? all : {};
  } catch {
    return {};
  }
}

/** The server's API token, or null. */
export async function token(name) {
  return (await readTokens())[name] ?? null;
}

/** Sets (or with null removes) a server's token; `previous` moves it on a rename. */
export async function writeTokens(name, value, previous = name) {
  const all = await readTokens();
  const keep = value ?? (previous !== name ? all[previous] : null);
  delete all[previous];
  if (keep) all[name] = keep;
  else delete all[name];
  const dir = tokensDir(), file = tokensFile();
  await fs.mkdir(dir, { recursive: true });
  // Created private before any token is written to it, and made private again after.
  await exec("sh", ["-c", 'umask 077; [ -e "$1" ] || : > "$1"; chmod 700 "$0"', dir, file]).catch(() => null);
  await fs.writeFile(file, `${JSON.stringify(all, null, 2)}\n`);
  await exec("chmod", ["600", file]).catch(() => null);
}
