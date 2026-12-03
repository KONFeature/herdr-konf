import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aliasError, attachments, defaultOrgId, detachGone, disconnectedSandboxes, dockPath, dockShown, dockToggle, duration, errorMessage, filterRepos, lastLine,
  machineName, machineSpaces,
  normalizeUrl, parseSshG, parseTarget, repoParts, sandboxView, serverNameError, sortSandboxes, spawnRequest,
  sshMatches, sshTarget, suggestedAlias,
  authorizeUrl, base64url, callbackResult, isOAuth, keyRegistered, knownHostsLines, LISTENER_PY, needsRefresh,
  oauthEndpoints, oauthError, parseFingerprint, registrationBody, SSH_SETUP_SH, sshProblem, suggestedName, tokenRecord,
} from "./model.js";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("serverNameError: short lowercase names, not taken", () => {
  assert.equal(serverNameError("work"), null);
  assert.equal(serverNameError("home-2"), null);
  assert.match(serverNameError(""), /short name/);
  assert.match(serverNameError("Work"), /Lowercase/);
  assert.match(serverNameError("-x"), /Lowercase/);
  assert.match(serverNameError("a".repeat(17)), /at most 16/);
  assert.match(serverNameError("work", ["work"]), /already/);
});

test("normalizeUrl: adds https, drops trailing slashes, refuses the rest", () => {
  assert.equal(normalizeUrl("atelier.example.com"), "https://atelier.example.com");
  assert.equal(normalizeUrl(" HTTPS://Atelier.Example.com/ "), "https://atelier.example.com");
  assert.equal(normalizeUrl("http://localhost:4000/"), "http://localhost:4000");
  assert.equal(normalizeUrl("https://example.com/atelier/"), "https://example.com/atelier");
  assert.equal(normalizeUrl("ftp://example.com"), null);
  assert.equal(normalizeUrl("https://user:pw@example.com"), null);
  assert.equal(normalizeUrl("https://example.com/?q=1"), null);
  assert.equal(normalizeUrl(""), null);
});

test("aliasError and suggestedAlias", () => {
  assert.equal(aliasError("atelier-work"), null);
  assert.match(aliasError(""), /Name/);
  assert.match(aliasError("a b"), /only/);
  assert.match(aliasError("-x"), /only/);
  assert.equal(suggestedAlias({ alias: "atelier-home" }, "work"), "atelier-home");
  assert.equal(suggestedAlias({}, "work"), "atelier-work");
  assert.equal(suggestedAlias(null, ""), "atelier");
  // `atelier` is the setting's default: two servers would share it.
  assert.equal(suggestedAlias({ alias: "atelier" }, "work"), "atelier-work");
});

test("suggestedName: the alias's end, else the host's own name, never taken", () => {
  assert.equal(suggestedName({ alias: "atelier-work" }, "https://x.example.com"), "work");
  assert.equal(suggestedName({ alias: "atelier" }, "https://atelier.acme.dev"), "acme");
  assert.equal(suggestedName({}, "https://atelier.eu-1.acme.dev"), "acme");
  assert.equal(suggestedName({}, "https://console.acme.dev"), "acme");
  assert.equal(suggestedName({}, "http://localhost:4000"), "atelier");
  assert.equal(suggestedName({}, "http://127.0.0.1:4000"), "atelier");
  assert.equal(suggestedName({ alias: "atelier-work" }, "", ["work", "work-2"]), "work-3");
  assert.equal(serverNameError(suggestedName({ alias: "atelier-A_Very.Long.Name.Indeed" }, "")), null);
});

test("parseSshG and sshMatches: the alias must reach the gateway", () => {
  const set = parseSshG("user dev\nhostname ssh.example.test\nport 2222\nidentityfile ~/.ssh/atelier-work/id_ed25519\nidentityfile ~/.ssh/id_rsa\n");
  assert.deepEqual(set, { hostname: "ssh.example.test", port: 2222, identityFile: "~/.ssh/atelier-work/id_ed25519" });
  assert.equal(sshMatches(set, { host: "SSH.example.test", port: 2222 }), true);
  assert.equal(sshMatches(set, { host: "ssh.example.test", port: 22 }), false);
  // Not in the config: ssh resolves the alias to itself, port 22.
  assert.equal(sshMatches(parseSshG("hostname atelier-work\nport 22\n"), { host: "ssh.example.test", port: 2222 }), false);
  assert.equal(sshMatches(set, null), false);
});

test("machine names, targets and attachments", () => {
  assert.equal(machineName("work", "abc123"), "work-abc123");
  assert.equal(sshTarget("atelier-work", "abc123"), "abc123@atelier-work");
  assert.deepEqual(parseTarget("abc123@atelier-work"), { sandboxId: "abc123", alias: "atelier-work" });
  assert.equal(parseTarget("vps"), null);
  const servers = [{ name: "work", alias: "atelier-work" }, { name: "home", alias: "atelier-home" }];
  const machines = [
    { name: "work-abc", target: "abc@atelier-work" },
    { name: "renamed", target: "def@atelier-home" },
    { name: "vps", target: "vps" },
    { name: "other", target: "x@somewhere" },
  ];
  assert.deepEqual(Object.keys(attachments(machines, servers)).sort(), ["home/def", "work/abc"]);
  assert.equal(attachments(machines, servers)["home/def"].name, "renamed");
});

test("disconnectedSandboxes: saved servers' machines that aren't connected", () => {
  const servers = [{ name: "work", alias: "atelier-work" }, { name: "home", alias: "atelier-home" }];
  const machines = [
    { name: "work-up", target: "up@atelier-work", state: "connected" },
    { name: "work-gone", target: "gone@atelier-work", state: "unreachable" },
    { name: "home-wait", target: "wait@atelier-home", state: "connecting" },
    { name: "vps", target: "vps", state: "unreachable" },
    { name: "other", target: "x@somewhere", state: "unreachable" },
  ];
  assert.deepEqual(disconnectedSandboxes(machines, servers).map((c) => [c.server.name, c.sandboxId, c.machine]),
    [["work", "gone", "work-gone"], ["home", "wait", "home-wait"]]);
  assert.deepEqual(disconnectedSandboxes(null, servers), []);
});

test("detachGone: only a 404 detaches, and only what was removed is reported", async () => {
  const servers = [{ name: "work", alias: "atelier-work" }];
  const m = (id, state = "unreachable") => ({ name: `work-${id}`, target: `${id}@atelier-work`, state });
  const answers = {
    gone: { status: 404 }, // destroyed, or no longer yours: detach
    paused: null, // the server has it: keep
    signedout: { status: 401 }, offline: { status: 0 }, broken: { status: 502 }, // unsure: keep
    raced: { status: 404 }, // another copy detached it first
    busy: { status: 404 }, // being opened from the panel: leave it
  };
  const asked = [], detached = [];
  const done = await detachGone(
    [m("up", "connected"), ...Object.keys(answers).map((id) => m(id))],
    servers,
    {
      lookup: async (server, id) => { asked.push(id); if (answers[id]) throw answers[id]; return { id, status: "paused" }; },
      detach: async (name) => { detached.push(name); return name !== "work-raced"; },
      skip: (c) => c.sandboxId === "busy",
    },
  );
  assert.deepEqual(asked, ["gone", "paused", "signedout", "offline", "broken", "raced"]);
  assert.deepEqual(detached, ["work-gone", "work-raced"]);
  assert.deepEqual(done.map((c) => c.machine), ["work-gone"]);
});

test("machineSpaces: the most urgent status of the machine's spaces", () => {
  const spaces = [
    { id: "a", machine: "work-abc", status: "working" },
    { id: "b", machine: "work-abc", status: "blocked" },
    { id: "c", machine: null, status: "blocked" },
    { id: "d", machine: "work-abc", status: null },
  ];
  const r = machineSpaces(spaces, "work-abc");
  assert.deepEqual(r.spaces.map((s) => s.id), ["a", "b", "d"]);
  assert.equal(r.status, "blocked");
  assert.equal(machineSpaces(spaces, "none").status, null);
});

test("repoParts", () => {
  assert.deepEqual(repoParts("https://github.com/acme/web.git"), { owner: "acme", name: "web" });
  assert.deepEqual(repoParts("git@github.com:acme/web.git"), { owner: "acme", name: "web" });
  assert.equal(repoParts("nope"), null);
});

test("sandboxView: name, repo folder, owner, enforce-mode pause time", () => {
  const now = Date.parse("2026-01-01T10:00:00Z");
  const v = sandboxView({
    id: "abc", status: "running", createdAt: "2026-01-01T09:00:00Z",
    annotations: { "atelier.dev/name": "login fix", "atelier.dev/owner-email": "me@example.com" },
    metadata: { name: "web" },
    repos: [{ url: "https://github.com/acme/web.git", branch: "fix" }],
    idle: { mode: "enforce", pausesAt: "2026-01-01T11:20:00Z" },
  }, now);
  assert.equal(v.name, "login fix");
  assert.equal(v.owner, "me@example.com");
  assert.equal(v.folder, "/home/dev/web");
  assert.deepEqual(v.repos.map((r) => [r.owner, r.name, r.branch]), [["acme", "web", "fix"]]);
  assert.equal(v.pausesIn, 80 * 60000);
  // Observe mode never pauses; no repo: the home folder; metadata name as fallback.
  const w = sandboxView({ id: "x", status: "running", metadata: { name: "web" }, idle: { mode: "observe", pausesAt: "2026-01-01T11:00:00Z" } }, now);
  assert.equal(w.pausesIn, null);
  assert.equal(w.folder, "/home/dev");
  assert.equal(w.name, "web");
  assert.equal(sandboxView({ id: "y" }).status, "unknown");
  // GET /v1/sandboxes/:id has no repos, but says where it cloned them.
  assert.equal(sandboxView({ id: "z", bootedFrom: { repoHeads: { "/home/dev/web": "abc" } } }).folder, "/home/dev/web");
  assert.equal(sandboxView({ id: "z", bootedFrom: { repoHeads: { "./api": "abc" } } }).folder, "/home/dev/api");
});

test("sortSandboxes: running, creating, paused, the rest; newest first", () => {
  const list = [
    { id: "p", status: "paused", createdAt: "2" },
    { id: "r1", status: "running", createdAt: "1" },
    { id: "e", status: "error", createdAt: "9" },
    { id: "r2", status: "running", createdAt: "3" },
    { id: "c", status: "creating", createdAt: "0" },
  ];
  assert.deepEqual(sortSandboxes(list).map((s) => s.id), ["r2", "r1", "c", "p", "e"]);
});

test("duration", () => {
  assert.equal(duration(10_000), "<1m");
  assert.equal(duration(90_000), "2m");
  assert.equal(duration(60 * 60000), "1h");
  assert.equal(duration(80 * 60000), "1h 20m");
  assert.equal(duration(72 * 3600_000), "3d");
});

test("filterRepos: every word, names first, recent first, no archived", () => {
  const repos = [
    { fullName: "acme/web", name: "web", pushedAt: "2026-01-02" },
    { fullName: "acme/web-old", name: "web-old", pushedAt: "2026-01-03", archived: true },
    { fullName: "webco/api", name: "api", pushedAt: "2026-01-04" },
    { fullName: "acme/site", name: "site", pushedAt: "2026-01-05" },
  ];
  assert.deepEqual(filterRepos(repos, "").map((r) => r.fullName), ["acme/site", "webco/api", "acme/web"]);
  assert.deepEqual(filterRepos(repos, "web").map((r) => r.fullName), ["acme/web", "webco/api"]);
  assert.deepEqual(filterRepos(repos, "acme si").map((r) => r.fullName), ["acme/site"]);
  assert.equal(filterRepos(repos, "", 1).length, 1);
});

test("spawnRequest: clone-at-boot fallback, branch only when not the default", () => {
  const repo = { name: "web", fullName: "acme/web", cloneUrl: "https://github.com/acme/web.git", defaultBranch: "main" };
  assert.deepEqual(spawnRequest({ repo, branch: "main", setup: ["bun install"], orgId: "org1" }), {
    source: { image: "dev-base" },
    repo: { url: repo.cloneUrl, bake: false, setup: ["bun install"] },
    metadata: { name: "web", repo: "acme/web" },
    orgId: "org1",
  });
  const b = spawnRequest({ repo, branch: "fix", name: " login fix ", image: "dev-cloud" });
  assert.deepEqual(b.source, { image: "dev-cloud" });
  assert.deepEqual(b.repo, { url: repo.cloneUrl, branch: "fix", bake: false });
  assert.deepEqual(b.metadata, { name: "web", repo: "acme/web", branch: "fix" });
  assert.deepEqual(b.annotations, { "atelier.dev/name": "login fix" });
  assert.equal("orgId" in b, false);
});

test("defaultOrgId: the server's default, else mine, else the first", () => {
  assert.equal(defaultOrgId([{ id: "a", mine: true }, { id: "b", default: true }]), "b");
  assert.equal(defaultOrgId([{ id: "a" }, { id: "b", mine: true }]), "b");
  assert.equal(defaultOrgId([{ id: "a" }]), "a");
  assert.equal(defaultOrgId([]), null);
});

test("lastLine: the last printed line, colors stripped", () => {
  assert.equal(lastLine("cloning\n\x1b[32mbooting\x1b[0m\n\n"), "booting");
  assert.equal(lastLine(""), null);
  assert.equal(lastLine(undefined), null);
});

const layoutTree = (panel = {}, stack = {}) => ({
  id: "root", type: "row", children: [
    { id: "sidebar", type: "column", children: [{ id: "spaces", type: "block", content: { mod: "spaces" } }] },
    { id: "work", type: "column", children: [{ id: "work-body", type: "row", children: [
      { id: "main", type: "block" },
      { id: "panel", type: "column", hidden: true, ...panel, children: [
        { id: "panel-body", type: "stack", active: "files", ...stack, children: [
          { id: "files", type: "block", content: { mod: "file-explorer" } },
          { id: "atelier", type: "block", content: { mod: "atelier" } },
        ] },
      ] },
    ] }] },
  ],
});

test("dockPath and dockShown", () => {
  assert.deepEqual(dockPath(layoutTree(), "atelier").map((n) => n.id), ["root", "work", "work-body", "panel", "panel-body", "atelier"]);
  assert.equal(dockPath(layoutTree(), "nope"), null);
  assert.equal(dockShown(dockPath(layoutTree(), "atelier")), false);
  assert.equal(dockShown(dockPath(layoutTree({ hidden: false }), "atelier")), false, "another child is active");
  assert.equal(dockShown(dockPath(layoutTree({ hidden: false }, { active: "atelier" }), "atelier")), true);
  // A dialog copy (props.view) is not the dock.
  const withDialog = { type: "row", children: [{ type: "block", content: { mod: "atelier", props: { view: "spawn" } } }] };
  assert.equal(dockPath(withDialog, "atelier"), null);
});

test("dockToggle: select and show when hidden, hide the side column when shown", () => {
  assert.deepEqual(dockToggle(dockPath(layoutTree(), "atelier")), [
    ["layout.select", { stack: "panel-body", child: "atelier" }],
    ["layout.show", { id: "panel" }],
  ]);
  assert.deepEqual(dockToggle(dockPath(layoutTree({ hidden: false }), "atelier")), [["layout.select", { stack: "panel-body", child: "atelier" }]]);
  assert.deepEqual(dockToggle(dockPath(layoutTree({ hidden: false }, { active: "atelier" }), "atelier")), [["layout.hide", { id: "panel" }]]);
  assert.deepEqual(dockToggle(null), []);
});

test("errorMessage", () => {
  assert.match(errorMessage(401, ""), /refused the token/);
  assert.equal(errorMessage(404, '{"error":"NotFound","message":"Sandbox not found"}'), "Sandbox not found (404)");
  assert.equal(errorMessage(500, "boom"), "boom (500)");
  assert.equal(errorMessage(502, ""), "The server answered 502");
  assert.match(errorMessage(403, '{"message":"admins only"}'), /Not allowed: admins only/);
});

// ── signing in ───────────────────────────────────────────────────────────

const BASE = "https://atelier.example.com";
const SERVER_DOC = {
  issuer: BASE,
  authorization_endpoint: `${BASE}/oauth/authorize`,
  token_endpoint: `${BASE}/oauth/token`,
  registration_endpoint: `${BASE}/oauth/register`,
  revocation_endpoint: `${BASE}/oauth/revoke`,
  code_challenge_methods_supported: ["S256"],
};

test("oauthEndpoints: from the discovery documents; a server without them says so", () => {
  const e = oauthEndpoints({ resource: BASE, authorization_servers: [BASE] }, SERVER_DOC, BASE);
  assert.deepEqual(e, { issuer: BASE, resource: BASE, authorize: SERVER_DOC.authorization_endpoint, token: SERVER_DOC.token_endpoint, register: SERVER_DOC.registration_endpoint, revoke: SERVER_DOC.revocation_endpoint });
  assert.match(oauthEndpoints(null, null, BASE).error, /no browser sign-in/);
  assert.match(oauthEndpoints(null, { ...SERVER_DOC, registration_endpoint: undefined }, BASE).error, /register/);
  assert.match(oauthEndpoints(null, { ...SERVER_DOC, code_challenge_methods_supported: ["plain"] }, BASE).error, /S256/);
  assert.equal(oauthEndpoints(null, SERVER_DOC, BASE).resource, BASE);
});

test("registrationBody: a public native client with a portless loopback redirect", () => {
  const b = registrationBody();
  assert.deepEqual(b.redirect_uris, ["http://127.0.0.1/callback"]);
  assert.equal(b.token_endpoint_auth_method, "none");
  assert.equal(b.client_name, "Herdr");
});

test("authorizeUrl: PKCE S256, the full scope on the server's root resource", () => {
  const e = oauthEndpoints({ resource: BASE }, SERVER_DOC, BASE);
  const u = new URL(authorizeUrl(e, { clientId: "atlc_1", redirectUri: "http://127.0.0.1:5000/callback", state: "st", challenge: "ch" }));
  assert.equal(u.origin + u.pathname, `${BASE}/oauth/authorize`);
  const q = Object.fromEntries(u.searchParams);
  assert.deepEqual(q, { response_type: "code", client_id: "atlc_1", redirect_uri: "http://127.0.0.1:5000/callback", state: "st", code_challenge: "ch", code_challenge_method: "S256", scope: "full", resource: BASE });
  assert.match(authorizeUrl({ ...e, authorize: `${BASE}/a?x=1` }, { clientId: "c", redirectUri: "r", state: "s", challenge: "c" }), /\/a\?x=1&response_type=code/);
});

test("base64url: RFC 7636's verifier and challenge example", () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const b64 = createHash("sha256").update(verifier).digest("base64");
  assert.equal(base64url(b64), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("callbackResult: our state, the server's issuer, a code", () => {
  const ctx = { state: "st", issuer: BASE };
  assert.deepEqual(callbackResult({ code: "c", state: "st", iss: BASE }, ctx), { code: "c" });
  assert.deepEqual(callbackResult({ code: "c", state: "st" }, ctx), { code: "c" });
  assert.deepEqual(callbackResult({ error: "cancelled" }, ctx), { cancelled: true });
  assert.match(callbackResult({ error: "timeout" }, ctx).error, /5 minutes/);
  assert.match(callbackResult(null, ctx).error, /5 minutes/);
  assert.match(callbackResult({ code: "c", state: "other" }, ctx).error, /another sign-in/);
  assert.match(callbackResult({ code: "c", state: "st", iss: "https://evil.test" }, ctx).error, /evil\.test/);
  assert.match(callbackResult({ error: "access_denied", state: "st" }, ctx).error, /Declined/);
  assert.equal(callbackResult({ error: "invalid_scope", error_description: "Bad scope", state: "st" }, ctx).error, "Bad scope");
  assert.match(callbackResult({ state: "st" }, ctx).error, /without a code/);
});

test("tokenRecord and needsRefresh: an hour, renewed a minute early; a refresh keeps the old refresh token if none comes", () => {
  const base = { client: "atlc_1", issuer: BASE, resource: BASE, token: `${BASE}/oauth/token`, revoke: `${BASE}/oauth/revoke` };
  const now = 1_000_000;
  const rec = tokenRecord(base, { access_token: "ato_a", refresh_token: "atr_a", expires_in: 3600, scope: "full" }, now);
  assert.deepEqual(rec, { kind: "oauth", ...base, access: "ato_a", refresh: "atr_a", scope: "full", expires: now + 3600_000 });
  assert.ok(isOAuth(rec) && !isOAuth("atl_x") && !isOAuth(null));
  assert.equal(needsRefresh(rec, now + 3500_000), false);
  assert.equal(needsRefresh(rec, now + 3550_000), true);
  assert.equal(needsRefresh("atl_x", now), false);
  const next = tokenRecord(rec, { access_token: "ato_b" }, now);
  assert.equal(next.refresh, "atr_a");
  assert.equal(next.client, "atlc_1");
  assert.throws(() => tokenRecord(base, {}, now), /without a token/);
});

test("oauthError: the RFC code and its description", () => {
  assert.deepEqual(oauthError(400, '{"error":"invalid_grant","error_description":"Refresh token revoked"}'), { code: "invalid_grant", message: "Refresh token revoked" });
  assert.deepEqual(oauthError(502, "<html>"), { code: null, message: "<html>" });
});

/** Runs the listener; resolves with { port, done } once it listens. */
function listen(state, seconds = 20) {
  const dir = mkdtempSync(join(tmpdir(), "atelier-listen-"));
  const portFile = join(dir, "port");
  const child = spawn("python3", ["-c", LISTENER_PY, state, portFile, String(seconds)]);
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  const done = new Promise((resolve) => child.on("close", (code) => { rmSync(dir, { recursive: true, force: true }); resolve({ code, out, portFileLeft: existsSync(portFile) }); }));
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const poll = () => {
      if (existsSync(portFile)) return resolve({ port: Number(readFileSync(portFile, "utf8")), done });
      if (Date.now() - started > 5000) return reject(new Error("the listener didn't start"));
      setTimeout(poll, 30);
    };
    poll();
  });
}

const hasPython = spawnSync("python3", ["-c", "1"]).status === 0;

test("LISTENER_PY: ignores what isn't its redirect, then prints the query", { skip: !hasPython }, async () => {
  const { port, done } = await listen("st-1");
  const get = (path) => fetch(`http://127.0.0.1:${port}${path}`).then(async (r) => ({ status: r.status, text: await r.text() }));
  assert.equal((await get("/favicon.ico")).status, 404);
  assert.equal((await get("/callback?code=c&state=other")).status, 404);
  assert.equal((await get("/cancel")).status, 404);
  const page = await get("/callback?code=c-1&state=st-1&iss=https%3A%2F%2Fatelier.example.com");
  assert.equal(page.status, 200);
  assert.match(page.text, /Signed in/);
  const { code, out, portFileLeft } = await done;
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(out), { code: "c-1", state: "st-1", iss: "https://atelier.example.com" });
  assert.equal(portFileLeft, false);
});

test("LISTENER_PY: cancel with the state, and escapes what the server said", { skip: !hasPython }, async () => {
  const a = await listen("st-2");
  assert.equal((await fetch(`http://127.0.0.1:${a.port}/cancel?state=st-2`)).status, 200);
  assert.deepEqual(JSON.parse((await a.done).out), { error: "cancelled" });

  const b = await listen("st-3");
  const r = await fetch(`http://127.0.0.1:${b.port}/callback?state=st-3&error=access_denied&error_description=%3Cb%3Eno%3C%2Fb%3E`);
  assert.match(await r.text(), /&lt;b&gt;no&lt;\/b&gt;/);
  assert.deepEqual(JSON.parse((await b.done).out), { state: "st-3", error: "access_denied", error_description: "<b>no</b>" });
});

test("LISTENER_PY: gives up after its time", { skip: !hasPython }, async () => {
  const { done } = await listen("st-4", 1);
  assert.deepEqual(JSON.parse((await done).out), { error: "timeout" });
});

// ── ssh ──────────────────────────────────────────────────────────────────

const CONN = { available: true, host: "ssh.example.test", port: 2222, hostKeys: ["ssh-ed25519 AAAAhost"] };

test("knownHostsLines: [host]:port off 22", () => {
  assert.deepEqual(knownHostsLines(CONN), ["[ssh.example.test]:2222 ssh-ed25519 AAAAhost"]);
  assert.deepEqual(knownHostsLines({ ...CONN, port: 22 }), ["ssh.example.test ssh-ed25519 AAAAhost"]);
});

const hasKeygen = spawnSync("ssh-keygen", ["-?"]).error === undefined;

test("SSH_SETUP_SH: writes the alias's folder and one Include line, keeps the rest and an existing key", { skip: !hasKeygen }, () => {
  const home = mkdtempSync(join(tmpdir(), "atelier-home-"));
  try {
    spawnSync("mkdir", ["-p", join(home, ".ssh")]);
    writeFileSync(join(home, ".ssh/config"), "Host other\n  HostName other.test\n");
    const run = () => spawnSync("sh", ["-c", SSH_SETUP_SH, "setup", "atelier-work", CONN.host, String(CONN.port), knownHostsLines(CONN).join("\n"), "atelier-work-test"], { env: { ...process.env, HOME: home }, encoding: "utf8" });
    assert.equal(run().status, 0);
    const key = readFileSync(join(home, ".ssh/atelier-work/id_ed25519"), "utf8");
    assert.equal(run().status, 0); // again: same key, still one Include
    assert.equal(readFileSync(join(home, ".ssh/atelier-work/id_ed25519"), "utf8"), key);
    assert.equal(readFileSync(join(home, ".ssh/config"), "utf8"), "Include ~/.ssh/atelier-work/config\n\nHost other\n  HostName other.test\n");
    assert.equal(readFileSync(join(home, ".ssh/atelier-work/known_hosts"), "utf8"), "[ssh.example.test]:2222 ssh-ed25519 AAAAhost\n");
    assert.match(readFileSync(join(home, ".ssh/atelier-work/config"), "utf8"), /^Host atelier-work\n  HostName ssh\.example\.test\n  Port 2222\n  IdentityFile ~\/\.ssh\/atelier-work\/id_ed25519\n  IdentitiesOnly yes\n/);
    const g = spawnSync("ssh", ["-G", "-F", join(home, ".ssh/config"), "atelier-work"], { env: { ...process.env, HOME: home }, encoding: "utf8" });
    assert.ok(sshMatches(parseSshG(g.stdout), CONN), g.stderr);
    const fp = parseFingerprint(spawnSync("ssh-keygen", ["-l", "-E", "sha256", "-f", join(home, ".ssh/atelier-work/id_ed25519")], { encoding: "utf8" }).stdout);
    assert.match(fp, /^SHA256:/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("parseFingerprint, keyRegistered: the server's SHA256 form, expired keys don't count", () => {
  assert.equal(parseFingerprint("256 SHA256:abc+/12 me@host (ED25519)\n"), "SHA256:abc+/12");
  assert.equal(parseFingerprint("nothing"), null);
  const now = Date.parse("2026-06-01T00:00:00Z");
  const keys = [{ fingerprint: "SHA256:a", expiresAt: "2026-01-01T00:00:00Z" }, { fingerprint: "SHA256:b", expiresAt: null }];
  assert.equal(keyRegistered(keys, "SHA256:a", now), false);
  assert.equal(keyRegistered(keys, "SHA256:b", now), true);
  assert.equal(keyRegistered(null, "SHA256:b", now), false);
});

test("sshProblem: what to say and which fix", () => {
  const s = { alias: "atelier-work" };
  assert.equal(sshProblem({ ...s, state: "ok" }), null);
  assert.equal(sshProblem({ ...s, state: "unknown" }), null);
  assert.equal(sshProblem({ ...s, state: "no-gateway" }).fix, undefined);
  assert.equal(sshProblem({ ...s, state: "no-host" }).fix, "setup");
  assert.match(sshProblem({ ...s, state: "elsewhere", resolved: { hostname: "a.test", port: 22 }, host: "b.test", port: 2222 }).text, /a\.test:22.*b\.test:2222/);
  assert.equal(sshProblem({ ...s, state: "no-key", keyPath: "~/.ssh/k" }).fix, "setup");
  assert.equal(sshProblem({ ...s, state: "unregistered", keyPath: "~/.ssh/k" }).fix, "register");
});
