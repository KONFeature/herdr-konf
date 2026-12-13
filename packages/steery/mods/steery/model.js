// The pure rules of the Steery panel, tested by model.test.mjs: how sessions group, what a
// row says, what Open does for a session, and the layout toggle.

/** Steery's server. The key the panel makes is a key of this server. */
export const SERVER = "https://steery.dev";

/** What the panel's key is called in `steery keys list`. */
export const KEY_NAME = "Herdr panel";

/** The panel's groups, in order, with the standings each holds (Steery's `Standing`). */
export const GROUPS = [
  { id: "needs", title: "Needs you", standings: ["needs_human", "failed"] },
  { id: "working", title: "Working", standings: ["starting", "thinking", "calling", "recovering"] },
  { id: "waiting", title: "Waiting", standings: ["waiting"] },
  { id: "quiet", title: "Quiet", standings: ["idle"] },
  { id: "parked", title: "Parked", standings: ["parked"] },
];

/** A standing Steery adds later shows with the quiet sessions: listed, never lost. */
const FALLBACK_GROUP = "quiet";

const groupOf = (standing) => GROUPS.find((g) => g.standings.includes(standing))?.id ?? FALLBACK_GROUP;

const seen = (s) => Date.parse(s.last_seen_at ?? "") || 0;

/** The groups that hold a session, in GROUPS order; each group's newest activity first. */
export function groupSessions(sessions) {
  const by = new Map(GROUPS.map((g) => [g.id, []]));
  for (const s of sessions ?? []) by.get(groupOf(s.standing)).push(s);
  return GROUPS.map((g) => ({ ...g, sessions: by.get(g.id).sort((a, b) => seen(b) - seen(a)) }))
    .filter((g) => g.sessions.length);
}

/** The theme color name of a standing's dot. */
export function standingColor(standing) {
  return {
    needs_human: "blocked",
    failed: "blocked",
    starting: "working",
    thinking: "working",
    calling: "working",
    recovering: "working",
    waiting: "done",
    idle: "idle",
  }[standing] ?? "dim";
}

/** "now", "5m", "3h", "2d". */
export function ago(ms) {
  if (!(ms >= 0)) return "";
  const m = Math.floor(ms / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

/** What a session's row shows. `here`: this computer's Steery key. */
export function sessionView(s, here, now = Date.now()) {
  const line = s.progress?.at(-1);
  return {
    id: s.id,
    title: s.topic || s.opening || s.external_id || s.id,
    sub: [s.chapter, s.key === here ? null : s.machine].filter(Boolean).join(" · "),
    // What it does now that no line says (a wait, a call) wins over its newest line.
    line: s.going?.words || line?.text || "",
    age: ago(now - seen(s)),
    color: standingColor(s.standing),
  };
}

/** What an open card's row shows (an Inbox row: `inbox_shows`). */
export function cardView(c, now = Date.now()) {
  const by = c.raised_by ?? {};
  return {
    id: c.id,
    title: c.heading || c.title || c.id,
    sub: [by.session_name, by.machine].filter(Boolean).join(" · "),
    age: ago(now - (Date.parse(c.alert_at ?? c.created_at ?? "") || now)),
  };
}

/** `ps -o pid=,pgid=` → { pid: pgid }. */
export function parsePgids(stdout) {
  const out = {};
  for (const line of String(stdout ?? "").split("\n")) {
    const [pid, pgid] = line.trim().split(/\s+/).map(Number);
    if (pid > 0 && pgid > 0) out[pid] = pgid;
  }
  return out;
}

/** The pids that hold sessions on this computer: Steery's `open.target.held`. */
export function heldPids(sessions, here) {
  return (sessions ?? [])
    .filter((s) => here && s.open?.machine === here && Number.isInteger(s.open?.target?.held))
    .map((s) => s.open.target.held);
}

/** What Open does for a session, from the `open` that the machine holding it reported
 *  (Steery's own Handover menu draws the same):
 *  - `focus`: a Herdr terminal holds it: show that terminal.
 *  - `run`: run its command (enter its folder, resume it in its harness) in a Herdr tab.
 *  - `copy`: it lives on another machine: copy the command to run there.
 *  - `running`: a run that Steery started holds it (`attached.owned`, a headless `pi --mode
 *    rpc`). A tab opened now loads the session once and never sees that run's next entries,
 *    and Steery does not count it as holding the session: watch the run in Steery instead.
 *  - `held`: a process outside Herdr holds it, on this computer or another.
 *  - `url`: the app that made it opens it at a link.
 *  - null: Steery names no way to open it.
 *  `pgids`: { pid: process group } of the held pids. Herdr runs a command as a shell job, so a
 *  terminal's foreground pid is the job's group leader, which can be a parent of the harness. */
export function openPlan(session, here, terminals, pgids = {}) {
  const open = session?.open;
  const target = open?.target;
  if (!target) return null;
  if (target.url) return { kind: "url", url: target.url };
  const local = Boolean(here) && open.machine === here;
  if (target.held !== undefined && target.held !== null) {
    if (local) {
      const pids = [target.held, pgids[target.held]].filter(Boolean);
      const t = (terminals ?? []).find((t) => t.state === "live" && pids.includes(t.foreground?.pid));
      if (t) return { kind: "focus", terminal: t.address };
    }
    return { kind: "held", pid: target.held, machine: local ? null : session.machine };
  }
  if (session.attached?.owned) return { kind: "running", machine: local ? null : session.machine };
  if (target.command) {
    if (!local) return { kind: "copy", command: target.command, machine: session.machine };
    // A tab this panel opened, before Steery reports its harness (pi may still ask to trust
    // the folder): its job is the command, as `runArgv` wrote it.
    const argv = runArgv(target.command);
    const t = (terminals ?? []).find((t) => t.state === "live" && sameArgv(t.foreground?.argv, argv));
    if (t) return { kind: "focus", terminal: t.address };
    return { kind: "run", command: target.command, folder: trimSlash(session.cwd) };
  }
  return null;
}

/** How a Herdr tab runs a session's command: as written, by `sh`. */
const runArgv = (command) => ["sh", "-c", command];

const sameArgv = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

const trimSlash = (path) => (path && path.length > 1 ? path.replace(/\/+$/, "") : path) || null;

/** The tab name for a session opened in Herdr. */
export function tabName(session) {
  const title = String(session?.topic || session?.opening || "").trim();
  return title.length > 40 ? `${title.slice(0, 39).trimEnd()}…` : title;
}

/** The Herdr command that runs a `run` plan: a new tab in this computer's space whose folder
 *  is the session's, else a new space there. The command is Steery's, run as written. */
export function runCommand(plan, session, spaces) {
  const argv = runArgv(plan.command);
  const name = tabName(session) || undefined;
  const space = plan.folder ? (spaces ?? []).find((s) => !s.machine && trimSlash(s.folder) === plan.folder) : null;
  if (space) return ["tab.new", { space: space.id, name, folder: plan.folder, argv }];
  return ["space.new", { machine: "", tab: name, argv, ...(plan.folder ? { folder: plan.folder } : {}) }];
}

/** A Steery address (`steery://session/<id>?workspace=…`) as the server's `/open/` link,
 *  which opens it in the Steery app, or on the web where the app is missing. */
export function openUrl(server, address) {
  const m = /^steery:\/\/(.+)$/.exec(String(address ?? ""));
  return m ? `${server}/open/${m[1]}` : null;
}

/** The workspace the panel shows: the chosen one if it is still there, else the person's own,
 *  else the first. */
export function pickWorkspace(list, chosen) {
  const all = Array.isArray(list) ? list : [];
  return all.find((w) => w.id === chosen) ?? all.find((w) => w.own) ?? all[0] ?? null;
}

/** The line a failed `steery` command explains itself with: its `why` (Steery's CLI writes
 *  `{error, why, next}` to stderr), else its last line. */
export function cliError(result) {
  const text = String(result?.stderr || result?.stdout || "").trim();
  for (const line of text.split("\n").reverse()) {
    try {
      const e = JSON.parse(line);
      if (e && (e.why || e.error)) return String(e.why || e.error);
    } catch {}
  }
  return text.split("\n").at(-1) || `steery exited with ${result?.code}`;
}

/** The key `steery keys put` printed: `{ id, parent, secret }`. `parent` is the machine's key
 *  that made it (the CLI runs as this computer), which is how Steery names this computer. */
export function parseIssuedKey(stdout) {
  const out = JSON.parse(String(stdout ?? "").trim());
  if (!out?.secret || !out?.key?.id) throw new Error("steery printed no key.");
  return { id: out.key.id, parent: out.key.parent ?? null, secret: out.secret };
}

// ── the layout block (as the Atelier and LibreChat mods) ───────────────────────

/** The path from the layout's root to the block that shows this mod as a panel. */
export function dockPath(root, mod) {
  const walk = (node, path) => {
    if (!node || typeof node !== "object") return null;
    const here = [...path, node];
    if (node.type === "block" && node.content?.mod === mod) return here;
    for (const child of node.children ?? []) {
      const found = walk(child, here);
      if (found) return found;
    }
    return null;
  };
  return walk(root, []);
}

const activeChild = (stack) => stack.active ?? stack.children?.[0]?.id;

/** Whether nothing on the path is hidden and every stack on it shows the path's child. */
export function dockShown(path) {
  if (!path) return false;
  return path.every((node, i) => !node.hidden && (node.type !== "stack" || activeChild(node) === path[i + 1]?.id));
}

/** The commands that show the block (select it in its stacks, show what hides it), or,
 *  when it shows, hide the side column it sits in (the node right under a row). */
export function dockToggle(path) {
  if (!path) return [];
  if (dockShown(path)) {
    for (let i = path.length - 1; i > 0; i--) {
      if (path[i - 1].type === "row" && path[i].id) return [["layout.hide", { id: path[i].id }]];
    }
    return [];
  }
  const out = [];
  path.forEach((node, i) => {
    const child = path[i + 1];
    if (node.type === "stack" && child?.id && activeChild(node) !== child.id) out.push(["layout.select", { stack: node.id, child: child.id }]);
  });
  for (const node of path) if (node.hidden && node.id) out.push(["layout.show", { id: node.id }]);
  return out;
}
