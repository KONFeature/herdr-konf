// The panel's Steery key: `{ server, id, parent, secret }` in
// <app home>/data/steery/key.json (folder 700, file 600), never in shared state
// (shared.json is world-readable). Read on each request, so every copy sees a new key.

import * as fs from "fs/promises";
import { appHome, exec } from "herdr";

const dataDir = () => `${appHome()}/data/steery`;
const keyFile = () => `${dataDir()}/key.json`;

/** The stored key, or null. */
export async function credential() {
  try {
    const key = JSON.parse(await fs.readFile(keyFile(), "utf8"));
    return key?.secret && key?.server ? key : null;
  } catch {
    return null;
  }
}

/** Stores the key (null removes it). The folder and the file are made private first. */
export async function setCredential(key) {
  if (!key) {
    await fs.unlink(keyFile()).catch(() => null);
    return;
  }
  const dir = dataDir(), file = keyFile();
  await fs.mkdir(dir, { recursive: true });
  await exec("sh", ["-c", 'umask 077; : > "$1"; chmod 700 "$0"; chmod 600 "$1"', dir, file]);
  await fs.writeFile(file, `${JSON.stringify(key, null, 2)}\n`);
}
