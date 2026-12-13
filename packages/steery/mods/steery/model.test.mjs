import assert from "node:assert/strict";
import test from "node:test";
import {
  ago,
  cardView,
  cliError,
  groupSessions,
  heldPids,
  openPlan,
  openUrl,
  parseIssuedKey,
  parsePgids,
  pickWorkspace,
  runCommand,
  sessionView,
} from "./model.js";

const HERE = "key-here";
const AWAY = "key-away";

// Rows as Steery's `GET /v1/sessions` gives them, cut to the fields the panel reads.
const session = (over = {}) => ({
  id: "s1",
  address: "steery://session/s1?workspace=w1",
  external_id: "01-ext",
  harness: "pi",
  topic: "Inspect disk usage",
  chapter: "Measure the home folder",
  standing: "thinking",
  key: HERE,
  machine: "Work laptop",
  cwd: "/home/dev/.pi/wt/b1a3/app",
  last_seen_at: "2026-12-13T12:00:00Z",
  progress: [{ text: "Measure the caches." }],
  open: { machine: HERE, target: { command: "cd '/home/dev/.pi/wt/b1a3/app' && pi --session 01-ext" } },
  ...over,
});

test("sessions group by what they do now, newest first, and an unknown standing stays listed", () => {
  const groups = groupSessions([
    session({ id: "a", standing: "idle", last_seen_at: "2026-12-13T10:00:00Z" }),
    session({ id: "b", standing: "needs_human" }),
    session({ id: "c", standing: "calling", last_seen_at: "2026-12-13T09:00:00Z" }),
    session({ id: "d", standing: "thinking", last_seen_at: "2026-12-13T11:00:00Z" }),
    session({ id: "e", standing: "someday_new" }),
    session({ id: "f", standing: "parked" }),
  ]);
  assert.deepEqual(groups.map((g) => [g.title, g.sessions.map((s) => s.id)]), [
    ["Needs you", ["b"]],
    ["Working", ["d", "c"]],
    ["Quiet", ["e", "a"]],
    ["Parked", ["f"]],
  ]);
});

test("a row names the work, and the machine only when it is another one", () => {
  const now = Date.parse("2026-12-13T12:05:00Z");
  assert.deepEqual(sessionView(session(), HERE, now), {
    id: "s1",
    title: "Inspect disk usage",
    sub: "Measure the home folder",
    line: "Measure the caches.",
    age: "5m",
    color: "working",
  });
  const away = sessionView(session({ key: AWAY, machine: "build-box", going: { kind: "call", words: "Running du" } }), HERE, now);
  assert.equal(away.sub, "Measure the home folder · build-box");
  assert.equal(away.line, "Running du");
  assert.equal(sessionView(session({ topic: undefined, opening: "Check the backups" }), HERE, now).title, "Check the backups");
});

test("open on a command here runs it in a Herdr tab, in the space of its folder when there is one", () => {
  const s = session();
  const plan = openPlan(s, HERE, []);
  assert.deepEqual(plan, { kind: "run", command: s.open.target.command, folder: "/home/dev/.pi/wt/b1a3/app" });
  const argv = ["sh", "-c", s.open.target.command];
  assert.deepEqual(runCommand(plan, s, [{ id: "sp1", folder: "/home/dev/.pi/wt/b1a3/app/", machine: null }]),
    ["tab.new", { space: "sp1", name: "Inspect disk usage", folder: "/home/dev/.pi/wt/b1a3/app", argv }]);
  // A space of the same folder on another machine is not this computer's.
  assert.deepEqual(runCommand(plan, s, [{ id: "sp2", folder: "/home/dev/.pi/wt/b1a3/app", machine: "vps" }]),
    ["space.new", { machine: "", tab: "Inspect disk usage", argv, folder: "/home/dev/.pi/wt/b1a3/app" }]);
  // Once the tab runs it, Open shows that tab, before Steery names the harness's pid.
  assert.deepEqual(openPlan(s, HERE, [{ address: "t5", state: "live", foreground: { argv } }]), { kind: "focus", terminal: "t5" });
  assert.equal(openPlan(s, HERE, [{ address: "t6", state: "live", foreground: { argv: ["sh", "-c", "other"] } }]).kind, "run");
});

test("open waits while a run that Steery started holds the session", () => {
  // Steery's headless pi run is in it: a tab now would show a copy that stops updating.
  const s = session({ attached: { busy: false, owned: true } });
  assert.deepEqual(openPlan(s, HERE, []), { kind: "running", machine: null });
  assert.deepEqual(openPlan({ ...s, key: AWAY, machine: "build-box", open: { machine: AWAY, target: s.open.target } }, HERE, []), { kind: "running", machine: "build-box" });
  // Once that run ends, the command runs.
  assert.equal(openPlan(session({ attached: { busy: false } }), HERE, []).kind, "run");
});

test("open on a session another machine holds copies its command", () => {
  const s = session({ key: AWAY, machine: "build-box", open: { machine: AWAY, target: { command: "cd '/home/q' && pi --session x" } } });
  assert.deepEqual(openPlan(s, HERE, []), { kind: "copy", command: "cd '/home/q' && pi --session x", machine: "build-box" });
  // Without this computer's key, nothing is here.
  assert.equal(openPlan(session(), null, []).kind, "copy");
});

test("open on a held session shows the Herdr terminal whose job holds it", () => {
  const s = session({ open: { machine: HERE, target: { held: 4200 } } });
  const terminals = [
    { address: "t1", state: "live", foreground: { pid: 99 } },
    { address: "t2", state: "live", foreground: { pid: 4100 } },
  ];
  // The harness leads its own job: its pid is the foreground pid.
  assert.deepEqual(openPlan(s, HERE, [{ address: "t9", state: "live", foreground: { pid: 4200 } }]), { kind: "focus", terminal: "t9" });
  // Herdr ran `sh -c '<command>'`: the foreground pid is sh, the leader of the harness's group.
  assert.deepEqual(openPlan(s, HERE, terminals, { 4200: 4100 }), { kind: "focus", terminal: "t2" });
  // A finished terminal never holds it.
  assert.deepEqual(openPlan(s, HERE, [{ address: "t3", state: "finished", foreground: { pid: 4200 } }]), { kind: "held", pid: 4200, machine: null });
  assert.deepEqual(openPlan(session({ machine: "build-box", open: { machine: AWAY, target: { held: 7 } } }), HERE, terminals),
    { kind: "held", pid: 7, machine: "build-box" });
  assert.deepEqual(heldPids([s, session({ open: { machine: AWAY, target: { held: 7 } } }), session()], HERE), [4200]);
});

test("open follows an app's link, and does nothing without an open", () => {
  assert.deepEqual(openPlan(session({ open: { machine: AWAY, target: { url: "https://example.com/s/1" } } }), HERE, []), { kind: "url", url: "https://example.com/s/1" });
  assert.equal(openPlan(session({ open: undefined }), HERE, []), null);
});

test("a long topic is cut for the tab name", () => {
  const plan = openPlan(session(), HERE, []);
  const [, args] = runCommand(plan, session({ topic: "Measure every cache folder of the laptop and the build machines" }), []);
  assert.equal(args.tab, "Measure every cache folder of the lapto…");
});

test("Steery addresses open through the server's /open/ page", () => {
  assert.equal(openUrl("https://steery.dev", "steery://session/s1?workspace=w1"), "https://steery.dev/open/session/s1?workspace=w1");
  assert.equal(openUrl("https://steery.dev", "https://elsewhere"), null);
});

test("an Inbox row names the request and where it came from", () => {
  const now = Date.parse("2026-12-13T14:00:00Z");
  const card = { id: "c1", title: "Deploy?", heading: "Deploy the API?", alert_at: "2026-12-13T12:00:00Z", raised_by: { session_name: "Ship the API", machine: "build-box" } };
  assert.deepEqual(cardView(card, now), { id: "c1", title: "Deploy the API?", sub: "Ship the API · build-box", age: "2h" });
});

test("ages, process groups, workspaces, keys and command errors parse", () => {
  assert.deepEqual([ago(0), ago(59 * 60000), ago(47 * 3600000), ago(72 * 3600000), ago(NaN)], ["now", "59m", "47h", "3d", ""]);
  assert.deepEqual(parsePgids("  4200  4100\n  77 77\n\n"), { 4200: 4100, 77: 77 });
  const list = [{ id: "w1", own: false }, { id: "w2", own: true }];
  assert.equal(pickWorkspace(list, "w1").id, "w1");
  assert.equal(pickWorkspace(list, "gone").id, "w2");
  assert.equal(pickWorkspace([], null), null);
  assert.deepEqual(parseIssuedKey('{"key":{"id":"k1","parent":"m1","name":"Herdr panel"},"secret":"sk"}\n'), { id: "k1", parent: "m1", secret: "sk" });
  assert.throws(() => parseIssuedKey('{"key":{}}'));
  assert.equal(cliError({ code: 3, stderr: 'note\n{"error":"refused","why":"This key makes no keys.","next":"x"}\n' }), "This key makes no keys.");
  assert.equal(cliError({ code: 1, stderr: "plain failure\n" }), "plain failure");
});
