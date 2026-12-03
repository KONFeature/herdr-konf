import { test } from "node:test";
import assert from "node:assert/strict";
import {
  aliasError, attachments, defaultOrgId, dockPath, dockShown, dockToggle, duration, errorMessage, filterRepos, lastLine,
  machineName, machineSpaces,
  normalizeUrl, parseSshG, parseTarget, repoParts, sandboxView, serverNameError, sortSandboxes, spawnRequest,
  sshMatches, sshTarget, suggestedAlias,
} from "./model.js";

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
