import assert from "node:assert/strict";
import test from "node:test";
import {
  ago,
  cardView,
  cliError,
  conversation,
  dayStart,
  eventChanges,
  groupSessions,
  heldPids,
  linksOf,
  mergeSessions,
  needsHere,
  openPlan,
  openUrl,
  parseIssuedKey,
  parsePgids,
  parseSse,
  pickWorkspace,
  runCommand,
  sessionView,
  signInOf,
  snoozeChoices,
  throwView,
  usageView,
  uuidv4,
  uuidv7,
  watchCommand,
  watchPane,
  personRequests,
  personToken,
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
    session({ id: "g", standing: "waiting", snooze: { kind: "wait_ends", label: "Until waiting finishes" } }),
  ]);
  assert.deepEqual(groups.map((g) => [g.title, g.sessions.map((s) => s.id), Boolean(g.folds)]), [
    ["Needs you", ["b"], false],
    ["Working", ["d", "c"], false],
    ["Quiet", ["e", "a"], false],
    ["Snoozed", ["g"], true],
    ["Parked", ["f"], true],
  ]);
});

test("by workstream, the busiest workstream first and the sessions on none last", () => {
  const tags = [{ id: "w1", name: "workstream/billing" }, { id: "w2", name: "workstream/web" }, { id: "a1", name: "activity/fix" }];
  const groups = groupSessions([
    session({ id: "a", tags: ["a1"], last_seen_at: "2026-12-13T12:00:00Z" }),
    session({ id: "b", tags: ["w2", "a1"], last_seen_at: "2026-12-13T11:00:00Z" }),
    session({ id: "c", tags: ["w1"], last_seen_at: "2026-12-13T10:00:00Z" }),
    session({ id: "d", tags: ["w2"], standing: "parked" }),
  ], { by: "workstream", tags });
  assert.deepEqual(groups.map((g) => [g.title, g.sessions.map((s) => s.id)]), [
    ["web", ["b"]],
    ["billing", ["c"]],
    ["No workstream", ["a"]],
    ["Parked", ["d"]],
  ]);
});

test("live events: complete events only, and what they change", () => {
  const text = 'event: presence\ndata: {"machines":[]}\n\nevent: moved\ndata: {"sessions":["s1","s2"]}\n\n'
    + 'data: {"kind":"card.raised","subject_id":"c1"}\n\nevent: moved\ndata: {"sess';
  const { events, used } = parseSse(text);
  assert.equal(events.length, 3);
  assert.equal(text.slice(used), 'event: moved\ndata: {"sess');
  const changes = eventChanges(events);
  assert.deepEqual([...changes.sessions], ["s1", "s2"]);
  assert.equal(changes.cards, true);
  assert.equal(eventChanges(parseSse('event: moved\ndata: {"sessions":[]}\n\n').events).cards, false);
  // Rows read again replace theirs; an id asked for that came back with no row is gone.
  const list = [session({ id: "s1", topic: "old" }), session({ id: "s2" }), session({ id: "s3" })];
  assert.deepEqual(mergeSessions(list, [session({ id: "s1", topic: "new" }), session({ id: "s4" })], ["s1", "s2", "s4"])
    .map((s) => [s.id, s.topic]), [["s1", "new"], ["s3", "Inspect disk usage"], ["s4", "Inspect disk usage"]]);
});

test("the Pi extension learns which sessions here wait on their person, with the newest request", () => {
  const sessions = [
    session({ id: "a", external_id: "ext-a", standing: "needs_human" }),
    session({ id: "b", external_id: "ext-b", standing: "needs_human", going: { words: "Waiting on your answer" } }),
    session({ id: "c", external_id: "ext-c", standing: "needs_human", key: AWAY }),
    session({ id: "d", external_id: "ext-d", standing: "thinking" }),
  ];
  const cards = [
    { title: "Merge the fix?", created_at: "2026-12-13T10:00:00Z", raised_by: { session: "a" } },
    { title: "Deploy now?", created_at: "2026-12-13T11:00:00Z", raised_by: { session: "a" } },
  ];
  assert.deepEqual(needsHere(sessions, cards, HERE), { "ext-a": "Deploy now?", "ext-b": "Waiting on your answer" });
  assert.deepEqual(needsHere(sessions, cards, null), {});
});

test("usage reads as today's agent time and fresh tokens", () => {
  const v = usageView({ total: { working_secs: 6755.9, waiting_secs: 4877, asked: 5, answered: 3,
    tokens: { input: 150415603, cached: 146569339, cache_write: 3079976, output: 616353 } } });
  assert.equal(v.text, "Today 1h 52m · 1.4M tokens");
  assert.match(v.tip, /Requests: 5 raised, 3 answered/);
  assert.equal(usageView(null), null);
  const local = new Date(dayStart(Date.parse("2026-12-13T15:30:00")));
  assert.deepEqual([local.getHours(), local.getMinutes(), local.getDate()], [0, 0, 13]);
});

test("a session's links, snooze choices and conversation", () => {
  assert.deepEqual(linksOf(session({ pointers: ["packages/app", "https://github.com/acme/app/pull/12", "https://github.com/acme/app/pull/12"] })),
    [{ url: "https://github.com/acme/app/pull/12", label: "github.com/acme/app/pull/12" }]);
  const now = Date.parse("2026-12-13T15:00:00");
  assert.deepEqual(snoozeChoices(session({ standing: "waiting" }), now).map((c) => c.id), ["hour", "tomorrow", "waits"]);
  assert.equal(new Date(snoozeChoices(session(), now)[1].snooze.at).getHours(), 9);
  assert.deepEqual(snoozeChoices(session({ snooze: { label: "Until 9:00" } }), now), [{ id: "wake", label: "Unsnooze", snooze: null }]);
  assert.deepEqual(snoozeChoices(session({ standing: "parked" }), now), []);
  const talk = conversation({
    typed: [{ at: "2026-12-13T10:00:00Z", input: "i1", full: "Fix the build" }],
    replies: [{ at: "2026-12-13T10:00:05Z", id: "m1:thought", seq: 2, text: "Reading the log" }, { at: "2026-12-13T10:01:00Z", id: "m1", seq: 3, text: "Fixed." }, { at: "2026-12-13T10:01:01Z", id: "m2", seq: 4, text: " " }],
    progress: [{ at: "2026-12-13T10:00:30Z", seq: 9, text: "The build passes." }],
  });
  assert.deepEqual(talk.map((i) => [i.kind, i.text]), [["person", "Fix the build"], ["thought", "Reading the log"], ["line", "The build passes."], ["agent", "Fixed."]]);
});

test("words go into a named session, or to Steery's judge, with the person's own sign-in", () => {
  const v7 = uuidv7(Date.parse("2026-12-13T12:00:00Z"), Array(10).fill(255));
  assert.match(v7, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(parseInt(v7.replace(/-/g, "").slice(0, 12), 16), Date.parse("2026-12-13T12:00:00Z"));
  assert.match(uuidv4(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const [m1, p1, steer] = personRequests.words("@notes ship it", "s1");
  assert.deepEqual([m1, p1, Object.keys(steer), steer.words], ["POST", "/v1/sessions/steer", ["session", "throw", "attempt", "words"], "@notes ship it"]);
  const [m2, p2, judged] = personRequests.words("Check the backups");
  assert.deepEqual([m2, p2, Object.keys(judged), judged.body], ["PUT", "/v1/throws", ["id", "body"], "Check the backups"]);
  assert.deepEqual(personRequests.snooze("s1", null), ["POST", "/v1/sessions/s1/snooze", {}]);
  assert.deepEqual(personRequests.withdraw("t1"), ["DELETE", "/v1/throws/t1", null]);
  // The person's sign-in from `steery login`: for this server, and good for 30 more seconds.
  const now = 1_797_000_000_000;
  const kept = (over) => JSON.stringify({ server: "https://steery.example", access_token: "tok", expires_at: now / 1000 + 600, ...over });
  assert.equal(personToken(kept(), "https://steery.example", now), "tok");
  assert.equal(personToken(kept({ expires_at: now / 1000 + 10 }), "https://steery.example", now), null);
  assert.equal(personToken(kept({ server: "https://other.example" }), "https://steery.example", now), null);
  assert.equal(personToken(null, "https://steery.example", now), null);
  assert.deepEqual(throwView({ status: "deciding", deciding: { in_hand: "Reading 150 of 299" } }), { state: "deciding", text: "Reading 150 of 299" });
  assert.deepEqual(throwView({ status: "held", destination: { routes: [{ kind: "continue", name: "Nightly backups", why: "Same work" }] } }),
    { state: "held", text: "Continue “Nightly backups” · Same work" });
  assert.equal(throwView({ status: "bounced" }).state, "stopped");
  assert.equal(throwView({ status: "delivered" }).text, "Sent.");
  // A command that needs its person's sign-in exits 2 and prints it.
  const signIn = { code: "AB12-CD34", expires_at: 1797168878, url: "https://steery.example/oauth/device?user_code=AB12-CD34" };
  assert.deepEqual(signInOf({ code: 2, stdout: JSON.stringify({ sign_in: signIn }), stderr: '{"error":"sign_in"}' }), signIn);
  assert.equal(signInOf({ code: 1, stdout: "", stderr: '{"error":"invalid"}' }), null);
});

test("a session's Watch tab opens in the space of its folder, and is found again by its name", () => {
  const s = session();
  const spaces = [{ id: "sp1", folder: "/home/dev/.pi/wt/b1a3/app", machine: null, tabs: [{ id: "tb1", name: "Inspect disk usage · s1" }, { id: "tb2", name: "Inspect disk usage · s2" }] }];
  assert.deepEqual(watchCommand(s, spaces, "w1"), ["tab.new", { mod: "steery", props: { watch: "s1", workspace: "w1" }, name: "Inspect disk usage · s1", space: "sp1" }]);
  assert.deepEqual(watchCommand(s, [], "w1"), ["tab.new", { mod: "steery", props: { watch: "s1", workspace: "w1" }, name: "Inspect disk usage · s1" }]);
  // Another session of the same topic has its own Watch tab.
  assert.equal(watchPane(session({ id: "s2" }), [{ pane: "p2", mod: "steery", tab: "tb1" }, { pane: "p3", mod: "steery", tab: "tb2" }], spaces), "p3");
  assert.equal(watchPane(s, [{ pane: "p1", mod: "files", tab: "tb1" }, { pane: "p2", mod: "steery", tab: "tb1" }], spaces), "p2");
  assert.equal(watchPane(s, [{ pane: "p2", mod: "steery", tab: "tb9" }], spaces), null);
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
