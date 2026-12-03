// Whether this computer can ssh into a server's sandboxes, and the two fixes the mod
// offers: write the setup the console's Settings › SSH keys writes (~/.ssh/<alias>/ and an
// Include line), and add this computer's key to your SSH keys on the server.

import { exec, home, readTextFile } from "herdr";
import * as api from "./api.js";
import { resolveAlias } from "./machines.js";
import { keyRegistered, knownHostsLines, parseFingerprint, SSH_SETUP_SH, sshMatches } from "./model.js";

const expand = (path) => String(path ?? "").replace(/^~(?=\/|$)/, home());

/** The fingerprint of a key file (a private key's file holds its public half). */
async function fingerprint(path) {
  const r = await exec("ssh-keygen", ["-l", "-E", "sha256", "-f", expand(path)], { timeout: 10000 }).catch(() => null);
  return r?.code === 0 ? parseFingerprint(r.stdout) : null;
}

/** The public half: the `.pub` beside it, else from the private key (when it has no passphrase). */
async function publicKey(path) {
  const pub = await readTextFile(`${expand(path)}.pub`).catch(() => null);
  if (pub?.trim()) return pub.trim();
  const r = await exec("ssh-keygen", ["-y", "-P", "", "-f", expand(path)], { timeout: 10000 }).catch(() => null);
  return r?.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

/**
 * `{ state, alias, host, port, resolved, keyPath, fingerprint }`, state one of:
 * ok, no-gateway, no-host (the alias goes nowhere), elsewhere (to another address),
 * no-key (its key file is missing), unregistered (the server doesn't know the key),
 * unknown (the key can't be read here, so it isn't checked).
 * `server`: { name, url, alias } and, before it is saved, `credential`.
 */
export async function sshStatus(server, connection) {
  const base = { alias: server.alias, host: connection?.host ?? null, port: connection?.port ?? null };
  if (!connection || connection.available === false) return { ...base, state: "no-gateway" };
  const resolved = await resolveAlias(server.alias).catch(() => null);
  if (!sshMatches(resolved, connection)) {
    const nowhere = !resolved || resolved.hostname === server.alias;
    return { ...base, resolved, state: nowhere ? "no-host" : "elsewhere" };
  }
  const keyPath = resolved.identityFile;
  const print = keyPath ? await fingerprint(keyPath) : null;
  if (!print) {
    const there = keyPath ? await exec("test", ["-f", expand(keyPath)]).then((r) => r.code === 0).catch(() => false) : false;
    return { ...base, resolved, keyPath, state: there ? "unknown" : "no-key" };
  }
  const keys = await api.sshKeys(server).catch(() => null);
  if (!keys) return { ...base, resolved, keyPath, fingerprint: print, state: "unknown" };
  return { ...base, resolved, keyPath, fingerprint: print, state: keyRegistered(keys, print) ? "ok" : "unregistered" };
}

async function computerName() {
  const r = await exec("hostname", ["-s"]).catch(() => null);
  return r?.stdout?.trim() || "this computer";
}

/** Adds the key ssh uses for the alias to your SSH keys on the server. */
export async function registerKey(server, keyPath) {
  const pub = await publicKey(keyPath);
  if (!pub) throw new Error(`Can't read the public half of ${keyPath} (a key with a passphrase needs its .pub beside it).`);
  await api.addSshKey(server, pub, `Herdr · ${await computerName()}`.slice(0, 100));
}

/** Writes ~/.ssh/<alias>/ (keeping a key already there) and the Include line, then adds
 *  the key on the server when it isn't there yet. */
export async function setUpSsh(server, connection) {
  const r = await exec("sh", ["-c", SSH_SETUP_SH, "atelier-setup", server.alias, connection.host, String(connection.port),
    knownHostsLines(connection).join("\n"), `${server.alias}-${await computerName()}`], { timeout: 30000 });
  if (r.code !== 0) throw new Error(`The ssh setup failed: ${(r.stderr || r.stdout).trim().split("\n").pop()}`);
  const status = await sshStatus(server, connection);
  if (status.state === "unregistered") await registerKey(server, status.keyPath);
  else if (status.state !== "ok" && status.state !== "unknown") throw new Error(`ssh ${server.alias} still doesn't work (${status.state}).`);
}
