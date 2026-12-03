// Sandboxes as Herdr machines: `hc machine add <id>@<alias>` through the server's ssh
// gateway, with herdr-core copied in (`--install`, into ~/.local/bin, on the volume a
// pause keeps). The core there keeps its terminals, spaces and tabs across
// disconnects, and across a pause in its state folder (terminals come back as shells).

import { exec, hc, home, knownAgents, machines as liveMachines, run, spaces } from "herdr";
import { machineName, machineSpaces, parseSshG, SANDBOX_HOME, sshTarget } from "./model.js";

/** What hc said went wrong, in one line. */
function hcError(r) {
  const text = (r.stdout || r.stderr || "").trim();
  try {
    const e = JSON.parse(text).error;
    if (e?.message) return e.message;
  } catch {}
  return text.split("\n").filter((l) => !/post-quantum|store now, decrypt|openssh\.com\/pq/i.test(l)).pop() || "hc failed";
}

/** `hc` with a timeout (hc() has none): from PATH, else where its installer puts it. */
async function hcLong(args, timeout) {
  try {
    return await exec("hc", args, { timeout });
  } catch (e) {
    if (/timed? ?out/i.test(String(e?.message ?? e))) throw e;
    return exec(`${home()}/.local/bin/hc`, args, { timeout });
  }
}

/** Every machine `hc machine ls` knows ({ name, target, state, ... }), temporary ones left out. */
export async function listMachines() {
  const r = await hc(["machine", "ls", "--json"]);
  if (r.code !== 0) throw new Error(hcError(r));
  return (JSON.parse(r.stdout).machines ?? []).filter((m) => !m.temporary);
}

/** How ssh resolves the alias (`ssh -G` reads the config, connects nowhere). */
export async function resolveAlias(alias) {
  const r = await exec("ssh", ["-G", alias], { timeout: 10000 });
  return r.code === 0 ? parseSshG(r.stdout) : null;
}

/** Adds the sandbox as a machine (or finds it already added) and returns its name. */
export async function attach(server, sandboxId) {
  const target = sshTarget(server.alias, sandboxId);
  const there = (await listMachines()).find((m) => m.target === target);
  if (there) return there.name;
  const name = machineName(server.name, sandboxId);
  const r = await hcLong(["machine", "add", target, "--install", "--name", name, "--json"], 240000);
  if (r.code !== 0) throw new Error(hcError(r));
  try {
    return JSON.parse(r.stdout.trim().split("\n").pop()).name ?? name;
  } catch {
    return name;
  }
}

/** Forgets the machine here. Its core, terminals and spaces stay in the sandbox and come
 *  back when it is added again. True when it removed one, false when hc didn't know it. */
export async function detach(machine) {
  const r = await hc(["machine", "rm", machine]);
  if (r.code === 0) return true;
  if (/no machine|not found|unknown/i.test(hcError(r))) return false;
  throw new Error(hcError(r));
}

const wait = (cx, ms) => new Promise((resolve) => cx.timer.after(ms, () => resolve()));

/** Waits until Herdr has read the machine's layout (its spaces), at most `ms`. */
async function layoutRead(cx, machine, ms = 15000) {
  for (let waited = 0; waited < ms; waited += 300) {
    const m = liveMachines().find((x) => x.name === machine);
    if (m && m.layout !== "loading") return m.layout === "ready";
    await wait(cx, 300);
  }
  return false;
}

/** What a new space there starts: pi when that machine has it, else its shell. */
async function agentArgv(machine) {
  try {
    const pi = (await knownAgents({ on: machine })).find((a) => a.installed && (a.key === "pi" || a.run?.[0] === "pi"));
    if (pi) return pi.run;
  } catch {}
  const r = await exec("sh", ["-c", "command -v pi"], { on: machine }).catch(() => null);
  return r?.code === 0 && r.stdout.trim() ? ["pi"] : null;
}

/** Shows the machine's space (its first, or the one shown last), or makes one in `folder`. */
export async function openSpace(cx, machine, folder) {
  await layoutRead(cx, machine);
  const { spaces: here } = machineSpaces(spaces(), machine);
  if (here.length) {
    run("space.select", { id: (here.find((s) => s.active) ?? here[0]).id });
    return;
  }
  const exists = await exec("test", ["-d", folder], { on: machine }).then((r) => r.code === 0).catch(() => false);
  const argv = await agentArgv(machine);
  run("space.new", { machine, folder: exists ? folder : SANDBOX_HOME, ...(argv ? { argv } : {}) });
}
