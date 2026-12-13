// Steery's live events: `GET /v1/events` as a stream, for one workspace. Herdr's `fetch`
// returns a body only once it is complete, so curl runs it in the background and writes it to
// a file under <app home>/data/steery/events, which the panel's copies read as it grows. The
// panel in the layout starts it and keeps it going (`start`, `alive`, `stop`); every view
// reads it with a `Follower`.
//
// Each start is a run of its own (`<run>.sse`, `.pid`, `.exit`); `current.json` names the run
// and its workspace. A run stopped late writes its `.exit` only while its `.pid` is there, so
// it can't end the next run or stay behind.

import * as fs from "fs/promises";
import { exec } from "herdr";
import { parseSse, uuidv4 } from "./model.js";
import { dataDir, makePrivate } from "./store.js";

const dir = () => `${dataDir()}/events`;
const path = (name) => `${dir()}/${name}`;
const readText = (f) => fs.readFile(f, "utf8").catch(() => null);

/** The panel starts the stream again past this size, from Steery's newest event. */
export const MAX_BYTES = 256 * 1024;

/** Arguments: the folder, the run, the URL. The header file (with the key) is curl's only to
 *  read: it goes two seconds after start. `<run>.exit` holds curl's exit code once it ended. */
const STREAM_SH = String.raw`set -eu
cd "$1"
nohup sh -c '
  curl -sS -N --connect-timeout 20 -H @"$1.h" -o "$1.sse" "$2" 2> /dev/null &
  pid=$!
  echo "$pid" > "$1.pid"
  ( sleep 2; rm -f "$1.h" ) &
  code=0
  wait "$pid" || code=$?
  [ -e "$1.pid" ] && echo "$code" > "$1.exit.tmp" && mv "$1.exit.tmp" "$1.exit"
' sh "$2" "$3" > /dev/null 2>&1 &
`;

/** The current run: `{ run, workspace }`, or null. */
async function current() {
  try {
    const c = JSON.parse(await readText(path("current.json")));
    return c?.run ? c : null;
  } catch {
    return null;
  }
}

/** Whether the current run's curl still runs (after a reboot, or with its wrapper killed, it
 *  doesn't), and for which workspace. */
export async function alive() {
  const c = await current();
  if (!c) return { alive: false, workspace: null };
  const [pid, exit] = await Promise.all([readText(path(`${c.run}.pid`)), readText(path(`${c.run}.exit`))]);
  if (exit !== null || !Number(pid)) return { alive: false, workspace: c.workspace };
  const r = await exec("kill", ["-0", String(Number(pid))]).catch(() => null);
  return { alive: r?.code === 0, workspace: c.workspace };
}

/** Starts a run for `workspace` with `key`, in place of the one there. */
export async function start(key, workspace) {
  await stop();
  const run = uuidv4().slice(0, 8);
  await makePrivate();
  await fs.mkdir(dir(), { recursive: true });
  await exec("chmod", ["700", dir()]);
  await exec("sh", ["-c", 'umask 077; : > "$0"', path(`${run}.h`)]);
  await fs.writeFile(path(`${run}.h`), `Authorization: Bearer ${key.secret}\nSteery-Workspace: ${workspace}\nAccept: text/event-stream\n`);
  await fs.writeFile(path("current.json"), JSON.stringify({ run, workspace }));
  const r = await exec("sh", ["-c", STREAM_SH, "sh", dir(), run, `${key.server}/v1/events`]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || "Couldn't start curl.");
}

/** Ends the current run, and removes every run's files. */
export async function stop() {
  const c = await current();
  const pid = c ? Number(await readText(path(`${c.run}.pid`))) : 0;
  if (pid) await exec("kill", [String(pid)]).catch(() => null);
  const names = await fs.readdir(dir()).catch(() => []);
  await Promise.all(names.map((n) => fs.unlink(path(n)).catch(() => null)));
}

/** Reads the current run as it grows, each event once. */
export class Follower {
  constructor() {
    this.run = null;
    this.used = 0;
  }

  /** The events since the last call: `{ workspace, events, restarted, size }`. `restarted`: a
   *  new run took the place of the one followed, and starts at Steery's newest event, so what
   *  happened between is missed. `size`: the run's file so far. */
  async next() {
    const c = await current();
    const text = c ? (await readText(path(`${c.run}.sse`))) ?? "" : "";
    if (!c) return { workspace: null, events: [], restarted: false, size: 0 };
    let restarted = false;
    if (c.run !== this.run) {
      restarted = this.run !== null;
      this.run = c.run;
      this.used = 0;
    }
    const { events, used } = parseSse(text.slice(this.used));
    this.used += used;
    return { workspace: c.workspace, events, restarted, size: text.length };
  }
}
