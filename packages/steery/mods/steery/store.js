// What the panel keeps in <app home>/data/steery (folder 700): its Steery key, `{ server, id,
// parent, secret }` in key.json (600), never in shared state (shared.json is world-readable),
// read on each request so every copy sees a new key; and needs.json, what the herdr-bridge Pi
// extension reads (`writeNeeds`).

import * as fs from "fs/promises";
import { appHome, exec } from "herdr";

export const dataDir = () => `${appHome()}/data/steery`;
const keyFile = () => `${dataDir()}/key.json`;
const needsFile = () => `${dataDir()}/needs.json`;

/** Makes the folder, and the files given, private (700, 600) before anything is written. */
export async function makePrivate(...files) {
  const dir = dataDir();
  await fs.mkdir(dir, { recursive: true });
  await exec("sh", ["-c", 'umask 077; chmod 700 "$0"; for f; do [ -e "$f" ] || : > "$f"; chmod 600 "$f"; done', dir, ...files]);
}

/** The stored key, or null. */
export async function credential() {
  try {
    const key = JSON.parse(await fs.readFile(keyFile(), "utf8"));
    return key?.secret && key?.server ? key : null;
  } catch {
    return null;
  }
}

/** Stores the key (null removes it). */
export async function setCredential(key) {
  if (!key) {
    await fs.unlink(keyFile()).catch(() => null);
    return;
  }
  await makePrivate(keyFile());
  await fs.writeFile(keyFile(), `${JSON.stringify(key, null, 2)}\n`);
}

/** Tells the herdr-bridge Pi extension which sessions here wait on their person:
 *  `{ at, sessions: { <external id>: label } }`. `at` says the panel still runs: the extension
 *  drops a list older than 90 seconds. Written beside it, then moved in place, so the extension
 *  never reads half a file. Null removes the file. */
export async function writeNeeds(sessions) {
  if (!sessions) {
    await fs.unlink(needsFile()).catch(() => null);
    return;
  }
  const next = `${needsFile()}.next`;
  await makePrivate(next);
  await fs.writeFile(next, `${JSON.stringify({ at: Date.now(), sessions })}\n`);
  const r = await exec("mv", ["-f", next, needsFile()]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Couldn't write needs.json.");
}
