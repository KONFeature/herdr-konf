// A chat turn on its way. Herdr's `fetch` returns a body only once it is complete, so the
// request runs in a curl started in the background (`RUN_SH`), which writes the stream to a
// file the mod reads while it grows. It outlives the copy that started it: a reload or a
// layout switch picks the run up again from its files.

import * as fs from "fs/promises";
import { exec } from "herdr";
import { apiBase, randomId, RUN_SH } from "./model.js";
import { key as storedKey, makePrivate, runsDir } from "./store.js";

const path = (run, ext) => `${runsDir()}/${run}.${ext}`;
const readText = (file) => fs.readFile(file, "utf8").catch(() => null);

/** Starts a `POST /responses` with `body`; returns the run's id. */
export async function start(server, body) {
  const token = await storedKey(server.id);
  if (!token) throw new Error("No API key for this server. Add one with the gear on its row.");
  await makePrivate();
  const run = randomId();
  await fs.writeFile(path(run, "json"), JSON.stringify(body));
  await fs.writeFile(path(run, "h"), `Authorization: Bearer ${token}\n`);
  const r = await exec("sh", ["-c", RUN_SH, "sh", runsDir(), run, `${apiBase(server.url)}/responses`]);
  if (r.code !== 0) {
    await clean(run);
    throw new Error(r.stderr.trim() || "Couldn't start curl.");
  }
  return run;
}

/** What the run has written so far. `done` once curl ended, with its exit code and the HTTP
 *  status it saw (0 when it got none). `gone`: no trace of it (cleaned, or never started). */
export async function read(run) {
  const [sse, exit, http, err, pid, request] = await Promise.all(["sse", "exit", "http", "err", "pid", "json"].map((ext) => readText(path(run, ext))));
  return {
    sse: sse ?? "",
    done: exit !== null,
    exit: exit === null ? null : Number(exit.trim()) || 0,
    http: Number(String(http ?? "").trim()) || 0,
    stderr: err ?? "",
    pid: Number(String(pid ?? "").trim()) || null,
    gone: sse === null && exit === null && pid === null && request === null,
  };
}

/** Whether curl still runs (after a reboot, or with its wrapper killed, it doesn't). Ask
 *  only a run older than a second or two: its pid file comes a moment after `start`. */
export async function alive(run) {
  const { pid, done } = await read(run);
  if (done || !pid) return false;
  const r = await exec("kill", ["-0", String(pid)]).catch(() => null);
  return r?.code === 0;
}

/** Stop: ends curl, which drops the connection; LibreChat stops the run. */
export async function stop(run) {
  const { pid } = await read(run);
  if (pid) await exec("kill", [String(pid)]).catch(() => null);
}

/** Removes the run's files. */
export async function clean(run) {
  await Promise.all(["sse", "exit", "http", "err", "pid", "h", "json", "exit.tmp"].map((ext) => fs.unlink(path(run, ext)).catch(() => null)));
}
