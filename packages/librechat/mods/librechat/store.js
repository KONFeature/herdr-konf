// Where the mod keeps things. Servers (id, name, url) are in Herdr's shared state, which
// every copy of the mod (the panel, its dialog) sees and re-renders on. API keys never go
// there (shared.json is world-readable): they are in <app home>/data/librechat/tokens.json,
// keyed by server id, written compare-and-swap. Chats are one JSON file each under
// data/librechat/chats/, and running turns' files under data/librechat/runs/ (see
// stream.js). The folders are 700: only you can read what is in them.

import * as fs from "fs/promises";
import { appHome, exec, setShared, shared, writeTextFile } from "herdr";

const SERVERS = "librechat.servers";

/** `[{ id, name, url }]`, by name. */
export function servers() {
  const list = shared(SERVERS);
  return Array.isArray(list) ? list.filter((s) => s && s.id && s.name && s.url) : [];
}

export function saveServer(server) {
  const rest = servers().filter((s) => s.id !== server.id);
  setShared(SERVERS, [...rest, server].sort((a, b) => a.name.localeCompare(b.name)));
}

/** Forgets a server, its key, and the chats Herdr kept with it. */
export async function removeServer(id) {
  setShared(SERVERS, servers().filter((s) => s.id !== id));
  await setKey(id, null);
  for (const chat of await listChats()) if (chat.server === id) await deleteChat(chat.id);
}

export const dataDir = () => `${appHome()}/data/librechat`;
export const chatsDir = () => `${dataDir()}/chats`;
export const runsDir = () => `${dataDir()}/runs`;
const tokensFile = () => `${dataDir()}/tokens.json`;

/** Makes the folders (700) and the key file (600) before anything is written there. */
export async function makePrivate() {
  const dir = dataDir();
  await fs.mkdir(chatsDir(), { recursive: true });
  await fs.mkdir(runsDir(), { recursive: true });
  await exec("sh", ["-c", 'umask 077; [ -e "$1/tokens.json" ] || : > "$1/tokens.json"; chmod 700 "$1" "$1/chats" "$1/runs"; chmod 600 "$1/tokens.json"', "sh", dir]).catch(() => null);
}

function parse(text) {
  try {
    const all = JSON.parse(text);
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

const readText = (path) => fs.readFile(path, "utf8").catch(() => null);

/** The server's API key, or null. */
export async function key(id) {
  const value = parse(await readText(tokensFile()))[id];
  return typeof value === "string" && value ? value : null;
}

/** Sets a server's key (null removes it), retried when another copy wrote in between. */
export async function setKey(id, value) {
  await makePrivate();
  for (let attempt = 0; attempt < 6; attempt++) {
    const before = await readText(tokensFile());
    const all = parse(before);
    if (value) all[id] = value;
    else if (id in all) delete all[id];
    else return;
    try {
      await writeTextFile(tokensFile(), `${JSON.stringify(all, null, 2)}\n`, before);
      await exec("chmod", ["600", tokensFile()]).catch(() => null);
      return;
    } catch (e) {
      if (attempt === 5) throw e;
    }
  }
}

// ── chats ──────────────────────────────────────────────────────────────────

const chatFile = (id) => `${chatsDir()}/${id}.json`;

/** Every chat Herdr kept, as saved. Unreadable files are skipped. */
export async function listChats() {
  const names = await fs.readdir(chatsDir()).catch(() => []);
  const out = [];
  for (const name of names) {
    if (!/^[a-z0-9]+\.json$/.test(name)) continue;
    try {
      const chat = JSON.parse(await fs.readFile(`${chatsDir()}/${name}`, "utf8"));
      if (chat?.id && Array.isArray(chat.messages)) out.push(chat);
    } catch {}
  }
  return out;
}

/** Writes a chat whole (atomic replace). Only the copy streaming a chat writes it. */
export async function saveChat(chat) {
  await makePrivate();
  const text = `${JSON.stringify(chat)}\n`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await readText(chatFile(chat.id));
    try {
      await writeTextFile(chatFile(chat.id), text, before);
      return;
    } catch (e) {
      if (attempt === 2) throw e;
    }
  }
}

export async function deleteChat(id) {
  await fs.unlink(chatFile(id)).catch(() => null);
}
