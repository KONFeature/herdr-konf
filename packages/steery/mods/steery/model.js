// The pure rules of the Steery panel, tested by model.test.mjs: how sessions group, what a
// row says, what Open does for a session, Steery's live events, what the panel tells the Pi
// extension, usage, snooze, a session's conversation, words sent as the person, and the
// layout toggle.

/** Steery's server. The key the panel makes is a key of this server. */
export const SERVER = "https://steery.dev";

/** What the panel's key is called in `steery keys list`. */
export const KEY_NAME = "Herdr panel";

/** The status groups, in order, with the standings each holds (Steery's `Standing`). */
export const GROUPS = [
  { id: "needs", title: "Needs you", standings: ["needs_human", "failed"] },
  { id: "working", title: "Working", standings: ["starting", "thinking", "calling", "recovering"] },
  { id: "waiting", title: "Waiting", standings: ["waiting"] },
  { id: "quiet", title: "Quiet", standings: ["idle"] },
];

/** A standing Steery adds later shows with the quiet sessions: listed, never lost. */
const FALLBACK_GROUP = "quiet";

const groupOf = (standing) => GROUPS.find((g) => g.standings.includes(standing))?.id ?? FALLBACK_GROUP;

const seen = (s) => Date.parse(s.last_seen_at ?? "") || 0;

const WORKSTREAM = "workstream/";

/** The workstream a session is on: the first of its tags (`tags`, ids) that names one. */
function workstreamOf(s, names) {
  for (const id of s.tags ?? []) if (names.get(id)?.startsWith(WORKSTREAM)) return id;
  return null;
}

/** The panel's groups that hold a session, each newest activity first. `by: "status"`: what
 *  they do now, in GROUPS order. `by: "workstream"`: the workstream they are on, the group with
 *  the newest activity first, and the sessions on none last. Either way, snoozed sessions
 *  (`snooze`) and parked ones follow in their own groups, which fold (`folds`). `tags`: the
 *  workspace's tags (`{id, name}`), which name the workstreams. */
export function groupSessions(sessions, { by = "status", tags = [] } = {}) {
  const all = [...(sessions ?? [])].sort((a, b) => seen(b) - seen(a));
  const parked = all.filter((s) => s.standing === "parked");
  const snoozed = all.filter((s) => s.standing !== "parked" && s.snooze);
  const live = all.filter((s) => s.standing !== "parked" && !s.snooze);
  let groups;
  if (by === "workstream") {
    const names = new Map((tags ?? []).map((t) => [t.id, t.name]));
    const byId = new Map();
    for (const s of live) {
      const id = workstreamOf(s, names);
      const key = id ?? "none";
      if (!byId.has(key)) byId.set(key, { id: `ws-${key}`, title: id ? names.get(id).slice(WORKSTREAM.length) : "No workstream", sessions: [] });
      byId.get(key).sessions.push(s);
    }
    groups = [...byId.entries()].sort(([a], [b]) => (a === "none") - (b === "none")).map(([, g]) => g);
  } else {
    groups = GROUPS.map((g) => ({ id: g.id, title: g.title, sessions: live.filter((s) => groupOf(s.standing) === g.id) }));
  }
  groups.push({ id: "snoozed", title: "Snoozed", sessions: snoozed, folds: true });
  groups.push({ id: "parked", title: "Parked", sessions: parked, folds: true });
  return groups.filter((g) => g.sessions.length);
}

/** The rows of `list` with the rows Steery read again (`fresh`, for the ids in `asked`): a
 *  fresh row takes its id's place or joins the list, and an asked id that came back with no
 *  row is gone. */
export function mergeSessions(list, fresh, asked) {
  const byId = new Map((fresh ?? []).map((s) => [s.id, s]));
  const gone = new Set([...(asked ?? [])].filter((id) => !byId.has(id)));
  const out = (list ?? []).filter((s) => !gone.has(s.id)).map((s) => byId.get(s.id) ?? s);
  const known = new Set(out.map((s) => s.id));
  for (const s of fresh ?? []) if (!known.has(s.id)) out.push(s);
  return out;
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
    sub: [s.chapter, s.key === here ? null : s.machine, s.snooze?.label].filter(Boolean).join(" · "),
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
export function tabName(session, max = 40) {
  const title = String(session?.topic || session?.opening || "").trim();
  return title.length > max ? `${title.slice(0, max - 1).trimEnd()}…` : title;
}

/** A Watch tab's name: the session's, and the start of its id, since two sessions can share a
 *  topic and Herdr names no mod pane's props. */
export const watchTabName = (session) => `${tabName(session, 32) || "Steery"} · ${String(session.id).slice(0, 4)}`;

/** The Herdr command that runs a `run` plan: a new tab in this computer's space whose folder
 *  is the session's, else a new space there. The command is Steery's, run as written. */
export function runCommand(plan, session, spaces) {
  const argv = runArgv(plan.command);
  const name = tabName(session) || undefined;
  const space = plan.folder ? (spaces ?? []).find((s) => !s.machine && trimSlash(s.folder) === plan.folder) : null;
  if (space) return ["tab.new", { space: space.id, name, folder: plan.folder, argv }];
  return ["space.new", { machine: "", tab: name, argv, ...(plan.folder ? { folder: plan.folder } : {}) }];
}

/** The Herdr command that opens a session's Watch tab (its conversation, this mod as the
 *  tab's only pane, `props` naming the session and its workspace): in this computer's space of
 *  the session's folder, else the shown space. */
export function watchCommand(session, spaces, workspace) {
  const folder = trimSlash(session.cwd);
  const space = folder ? (spaces ?? []).find((s) => !s.machine && trimSlash(s.folder) === folder) : null;
  const props = { watch: session.id, workspace };
  return ["tab.new", { mod: "steery", props, name: watchTabName(session), ...(space ? { space: space.id } : {}) }];
}

/** The pane of a Watch tab already open for a session: this mod's pane in a tab of its name. */
export function watchPane(session, panes, spaces) {
  const name = watchTabName(session);
  const tabs = new Set((spaces ?? []).flatMap((s) => (s.tabs ?? []).filter((t) => t.name === name).map((t) => t.id)));
  return (panes ?? []).find((p) => p.mod === "steery" && tabs.has(p.tab))?.pane ?? null;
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

// ── Steery's live events (`GET /v1/events` as a stream) ─────────────────────────────

/** The complete events at the start of `text` (`text/event-stream`): `{ events, used }`, each
 *  event `{ event, data }` with `data` parsed (null when it is not JSON), `used` the length of
 *  text they take. An event still being written stays for the next read. */
export function parseSse(text) {
  const s = String(text ?? "");
  const events = [];
  let used = 0;
  for (let end = s.indexOf("\n\n"); end >= 0; end = s.indexOf("\n\n", used)) {
    const block = s.slice(used, end);
    used = end + 2;
    let event = "message";
    const data = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const i = line.indexOf(":");
      const field = i < 0 ? line : line.slice(0, i);
      const value = i < 0 ? "" : line.slice(i + 1).replace(/^ /, "");
      if (field === "event") event = value;
      else if (field === "data") data.push(value);
    }
    let parsed = null;
    try {
      parsed = data.length ? JSON.parse(data.join("\n")) : null;
    } catch {}
    events.push({ event, data: parsed });
  }
  return { events, used };
}

/** What events change of what the panel shows: `cards` (a request raised, answered,
 *  withdrawn…: a log event `card.*`), and the `sessions` that Steery names as moved. */
export function eventChanges(events) {
  const out = { cards: false, sessions: new Set() };
  for (const e of events ?? []) {
    if (e.event === "moved") for (const id of e.data?.sessions ?? []) out.sessions.add(id);
    if (`${e.data?.kind ?? e.event}`.startsWith("card.")) out.cards = true;
  }
  return out;
}

// ── what the Pi extension reads (`<app home>/data/steery/needs.json`) ────────────

/** The sessions on this computer that wait on their person (`needs_human`), by the harness's
 *  id (`external_id`): the herdr-bridge Pi extension shows its pi as blocked in Herdr while its
 *  session is listed. The label is the newest open request the session raised, else what
 *  Steery says it does. */
export function needsHere(sessions, cards, here) {
  const out = {};
  if (!here) return out;
  const newest = (a, b) => (Date.parse(b.created_at ?? "") || 0) - (Date.parse(a.created_at ?? "") || 0);
  for (const s of sessions ?? []) {
    if (s.standing !== "needs_human" || s.key !== here || !s.external_id) continue;
    const card = (cards ?? []).filter((c) => c.raised_by?.session === s.id).sort(newest)[0];
    out[s.external_id] = card?.title || s.going?.words || "Steery waits on you";
  }
  return out;
}

// ── usage (`GET /v1/usage`) ──────────────────────────────────────────────────────────

/** Local midnight of the day of `now`, as Steery reads a time. */
export function dayStart(now = Date.now()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

/** "45s", "12m", "3h 05m". */
export function duration(secs) {
  const s = Math.max(0, Math.round(secs || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** "950", "12k", "4.5M". */
export function count(n) {
  const v = Math.max(0, Math.round(n || 0));
  if (v < 1000) return String(v);
  if (v < 1e6) return `${Math.round(v / 1000)}k`;
  return `${(v / 1e6).toFixed(v < 1e7 ? 1 : 0)}M`;
}

/** Steery's tokens: fresh input (what no cache held: `input − cached − cache_write`) and
 *  output. */
export const freshTokens = (t) => Math.max(0, (t?.input ?? 0) - (t?.cached ?? 0) - (t?.cache_write ?? 0)) + (t?.output ?? 0);

/** The footer's usage: `{ text, tip }` from a usage read's `total`, or null. */
export function usageView(usage) {
  const t = usage?.total;
  if (!t) return null;
  return {
    text: `Today ${duration(t.working_secs)} · ${count(freshTokens(t.tokens))} tokens`,
    tip: [
      `Agent time today: ${duration(t.working_secs)}`,
      `Tokens: ${count(freshTokens(t.tokens))} fresh, ${count(t.tokens?.cached)} read from caches`,
      `Waiting on people: ${duration(t.waiting_secs)}`,
      `Requests: ${t.asked ?? 0} raised, ${t.answered ?? 0} answered`,
    ].join("\n"),
  };
}

// ── a session's links, snooze and conversation ─────────────────────────────────────

/** The web links a session points at (its `pointers`), as `{ url, label }`. */
export function linksOf(session) {
  const out = [];
  for (const p of session?.pointers ?? []) {
    const url = String(p ?? "").trim();
    if (!/^https?:\/\/\S+$/.test(url) || out.some((l) => l.url === url)) continue;
    const m = /^https?:\/\/(?:www\.)?([^/]+)(\/[^?#]*)?/.exec(url);
    const path = (m?.[2] ?? "").replace(/\/+$/, "");
    out.push({ url, label: `${m?.[1] ?? url}${path}` });
  }
  return out;
}

/** How a session can snooze now: `{ id, label, snooze }`, `snooze` what `sessions.snooze` takes
 *  (null wakes it). A parked session can't snooze; "until its waits end" needs a wait. */
export function snoozeChoices(session, now = Date.now()) {
  if (!session || session.standing === "parked") return [];
  if (session.snooze) return [{ id: "wake", label: "Unsnooze", snooze: null }];
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  const out = [
    { id: "hour", label: "1 hour", snooze: { kind: "time", at: new Date(now + 3600000).toISOString() } },
    { id: "tomorrow", label: "Tomorrow 9:00", snooze: { kind: "time", at: tomorrow.toISOString() } },
  ];
  if (["waiting", "needs_human"].includes(session.standing)) out.push({ id: "waits", label: "Until its waits end", snooze: { kind: "wait_ends" } });
  return out;
}

const at = (x) => Date.parse(x.at ?? "") || 0;

/** A session's conversation (`sessions.get`), oldest first: what its person typed (`person`),
 *  what its agent wrote (`agent`, or `thought` for its thinking), and the lines it put on
 *  Steery's timeline (`line`). */
export function conversation(session) {
  const items = [];
  for (const m of session?.typed ?? []) items.push({ kind: "person", key: `t-${m.input ?? m.at}`, at: m.at, text: m.full ?? m.text ?? "" });
  for (const r of session?.replies ?? []) {
    items.push({ kind: String(r.id ?? "").endsWith(":thought") ? "thought" : "agent", key: `r-${r.id}-${r.seq}`, at: r.at, text: r.text ?? "" });
  }
  for (const l of session?.progress ?? []) items.push({ kind: "line", key: `l-${l.seq}`, at: l.at, text: l.text ?? "" });
  return items.filter((i) => String(i.text).trim()).sort((a, b) => at(a) - at(b));
}

// ── words the person sends (`sessions.steer`, `throws.*`) ────────────────────────────

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const dashed = (h) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
const randomBytes = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 256));

/** A UUIDv7 (the time first): Steery names a throw with one. */
export function uuidv7(now = Date.now(), rand = randomBytes(10)) {
  const b = new Array(16);
  for (let i = 0; i < 6; i++) b[i] = Math.floor(now / 2 ** (8 * (5 - i))) % 256;
  b[6] = 0x70 | (rand[0] & 0x0f);
  b[7] = rand[1];
  b[8] = 0x80 | (rand[2] & 0x3f);
  for (let i = 9; i < 16; i++) b[i] = rand[i - 6];
  return dashed(hex(b));
}

/** A random UUID (v4): Steery names a press with one, so a retry is the same press. */
export function uuidv4(rand = randomBytes(16)) {
  const b = [...rand];
  b[6] = 0x40 | (b[6] & 0x0f);
  b[8] = 0x80 | (b[8] & 0x3f);
  return dashed(hex(b));
}

/** The requests the person's actions make, as `[method, path, body]`. Each one runs with the
 *  person's own sign-in: Steery reads a throw without `session` made by a machine's key as an
 *  agent's, which starts a new session at once, where the person's goes to its judge. */
export const personRequests = {
  /** Words into `session`, or, with none, where Steery decides: a judged throw, `deciding`,
   *  then held until the person sends it on (`submit`) or withdraws it. */
  words: (words, session) => session
    ? ["POST", "/v1/sessions/steer", { session, throw: uuidv7(), attempt: uuidv4(), words }]
    : ["PUT", "/v1/throws", { id: uuidv7(), body: words }],
  read: (id) => ["GET", `/v1/throws/${encodeURIComponent(id)}`, null],
  submit: (id) => ["POST", `/v1/throws/${encodeURIComponent(id)}/submit`, { attempt: uuidv4() }],
  withdraw: (id) => ["DELETE", `/v1/throws/${encodeURIComponent(id)}`, null],
  /** `snooze` from `snoozeChoices`; null wakes the session. */
  snooze: (session, snooze) => ["POST", `/v1/sessions/${encodeURIComponent(session)}/snooze`, snooze ? { snooze } : {}],
};

/** The person's sign-in that `steery login` keeps (`{ server, access_token, expires_at }`, in
 *  seconds), when it is for `server` and still good for `marginSecs`: its token, else null. */
export function personToken(text, server, now = Date.now(), marginSecs = 30) {
  try {
    const b = JSON.parse(String(text ?? ""));
    if (!b?.access_token || b.server?.replace(/\/+$/, "") !== server) return null;
    return Number(b.expires_at) * 1000 - now > marginSecs * 1000 ? b.access_token : null;
  } catch {
    return null;
  }
}

const ROUTE = { continue: "Continue", fork: "Fork", new: "Start a new session", move: "Move", back: "Back" };

/** Where a judged throw stands: `{ state, text }`. `deciding` (with how far the judge got),
 *  `held` (where it goes when sent: its first route), `sent`, or `stopped` (nothing takes it,
 *  or it was withdrawn). */
export function throwView(th) {
  if (!th) return null;
  if (th.status === "deciding") return { state: "deciding", text: th.deciding?.in_hand || "Steery reads your sessions" };
  if (th.status === "held") {
    const r = th.destination?.routes?.[0];
    const where = r ? [ROUTE[r.kind] ?? r.kind, r.name ? `“${r.name}”` : null].filter(Boolean).join(" ") : "Steery picked a place";
    return { state: "held", text: r?.why ? `${where} · ${r.why}` : where };
  }
  if (th.status === "bounced") return { state: "stopped", text: "Nothing can take these words now." };
  if (th.status === "withdrawn") return { state: "stopped", text: "Withdrawn." };
  return { state: "sent", text: "Sent." };
}

/** What Enter sends from a box: the text without the new line Enter typed, or null for
 *  Shift+Enter (a new line) and an empty box. Cmd/Ctrl+Enter (`secondary`) sends too. */
export function enterToSend(value, { secondary = false, shift = false } = {}, cursor = null) {
  if (shift && !secondary) return null;
  let text = String(value ?? "");
  if (cursor !== null && cursor > 0 && text[cursor - 1] === "\n") text = text.slice(0, cursor - 1) + text.slice(cursor);
  text = text.trim();
  return text || null;
}

/** The sign-in `steery login` asks for (it exits 2): `{ code, url, expires_at }`, or null. */
export function signInOf(result) {
  for (const line of `${result?.stdout ?? ""}\n${result?.stderr ?? ""}`.split("\n")) {
    try {
      const o = JSON.parse(line);
      if (o?.sign_in?.url) return o.sign_in;
    } catch {}
  }
  return null;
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
