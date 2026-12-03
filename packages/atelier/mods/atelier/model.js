// The Atelier mod's rules, without host calls (node --test loads this file).

export const SANDBOX_HOME = "/home/dev";
export const NAME_ANNOTATION = "atelier.dev/name";
export const OWNER_EMAIL_ANNOTATION = "atelier.dev/owner-email";
export const DEFAULT_IMAGE = "dev-base";

// ── servers ────────────────────────────────────────────────────────────────

/** A server's short name, which also starts its sandboxes' machine names. */
export function serverNameError(name, taken = []) {
  if (!name) return "Give it a short name, like work";
  if (!/^[a-z0-9][a-z0-9-]{0,15}$/.test(name)) return "Lowercase letters, digits and -, at most 16";
  if (taken.includes(name)) return `There is already a server called ${name}`;
  return null;
}

/** `atelier.example.com`, `https://atelier.example.com/` → `https://atelier.example.com`;
 *  null when it isn't an http(s) address. */
export function normalizeUrl(input) {
  let text = String(input ?? "").trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  const m = text.match(/^(https?):\/\/([a-z0-9.-]+(?::\d{1,5})?)(\/[^\s?#]*)?$/i);
  if (!m) return null;
  return `${m[1].toLowerCase()}://${m[2].toLowerCase()}${(m[3] ?? "").replace(/\/+$/, "")}`;
}

/** The ssh `Host` alias rule the Atelier server applies (`domain.ssh.alias`). */
export function aliasError(alias) {
  if (!alias) return "Name the ssh Host for this server";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(alias)) return "Letters, digits, . _ and - only";
  return null;
}

/** The alias to suggest: the server's own (newer servers name it), else `atelier-<name>`. */
export function suggestedAlias(connection, name) {
  return connection?.alias || (name ? `atelier-${name}` : "atelier");
}

/** `ssh -G <alias>` output → the fields that matter. */
export function parseSshG(stdout) {
  const out = {};
  for (const line of String(stdout ?? "").split("\n")) {
    const m = line.match(/^(hostname|port|user|identityfile)\s+(.*)$/);
    if (m && !(m[1] in out)) out[m[1]] = m[2].trim();
  }
  return { hostname: out.hostname ?? null, port: out.port ? Number(out.port) : null, identityFile: out.identityfile ?? null };
}

/** Whether ssh's view of the alias reaches the server's gateway. A Host missing from the
 *  config resolves to itself on port 22, which fails this. */
export function sshMatches(resolved, connection) {
  if (!resolved || !connection?.host) return false;
  return resolved.hostname?.toLowerCase() === String(connection.host).toLowerCase() && resolved.port === Number(connection.port);
}

// ── machines ───────────────────────────────────────────────────────────────

/** The Herdr machine a sandbox becomes: `<server>-<sandbox id>`. */
export const machineName = (server, sandboxId) => `${server}-${sandboxId}`;
/** How ssh reaches it through the server's gateway. */
export const sshTarget = (alias, sandboxId) => `${sandboxId}@${alias}`;

export function parseTarget(target) {
  const m = String(target ?? "").match(/^([^@\s]+)@([^@\s]+)$/);
  return m ? { sandboxId: m[1], alias: m[2] } : null;
}

/** `hc machine ls` entries that are sandboxes of these servers, keyed `<server>/<id>`. */
export function attachments(machines, servers) {
  const byAlias = new Map(servers.map((s) => [s.alias, s.name]));
  const out = {};
  for (const m of machines ?? []) {
    const t = parseTarget(m.target);
    const server = t && byAlias.get(t.alias);
    if (server) out[`${server}/${t.sandboxId}`] = m;
  }
  return out;
}

const URGENCY = { blocked: 4, done: 3, working: 2, idle: 1 };

/** The spaces Herdr shows on a machine and their most urgent agent status. */
export function machineSpaces(spaces, machine) {
  const here = (spaces ?? []).filter((s) => s.machine === machine);
  let status = null;
  for (const s of here) if (s.status && (URGENCY[s.status] ?? 0) > (URGENCY[status] ?? 0)) status = s.status;
  return { spaces: here, status };
}

// ── sandboxes ──────────────────────────────────────────────────────────────

/** `https://github.com/acme/web.git` → `{ owner: "acme", name: "web" }`. */
export function repoParts(url) {
  const m = String(url ?? "").replace(/\.git$/, "").replace(/\/+$/, "").match(/([^/:]+)\/([^/:]+)$/);
  return m ? { owner: m[1], name: m[2] } : null;
}

/** Where its repo is checked out: a clone path the sandbox reports (`bootedFrom.repoHeads`,
 *  on `GET /v1/sandboxes/:id`), else the first repo's name under the home, else the home. */
function repoFolder(sb, repos) {
  const clone = Object.keys(sb.bootedFrom?.repoHeads ?? {})[0];
  if (clone) return clone.startsWith("/") ? clone : `${SANDBOX_HOME}/${clone.replace(/^\.\//, "")}`;
  return repos.length ? `${SANDBOX_HOME}/${repos[0].name}` : SANDBOX_HOME;
}

/** What a row shows for one sandbox. `now` in ms. */
export function sandboxView(sb, now = Date.now()) {
  const repos = (sb.repos ?? []).map((r) => ({ ...repoParts(r.url), url: r.url, branch: r.branch ?? null })).filter((r) => r.name);
  const pausesAt = sb.idle?.mode === "enforce" && sb.status === "running" ? Date.parse(sb.idle?.pausesAt ?? "") : NaN;
  return {
    id: sb.id,
    status: sb.status ?? "unknown",
    name: sb.annotations?.[NAME_ANNOTATION] || sb.metadata?.name || null,
    owner: sb.annotations?.[OWNER_EMAIL_ANNOTATION] ?? null,
    repos,
    folder: repoFolder(sb, repos),
    pausesIn: Number.isFinite(pausesAt) ? Math.max(0, pausesAt - now) : null,
    createdAt: sb.createdAt ?? null,
  };
}

/** Running first, then the rest; newest first inside each. */
export function sortSandboxes(list) {
  const rank = (s) => (s.status === "running" ? 0 : s.status === "creating" ? 1 : s.status === "paused" ? 2 : 3);
  return [...list].sort((a, b) => rank(a) - rank(b) || String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
}

/** `90_000` → `1m`, `4_800_000` → `1h 20m`. */
export function duration(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
  return `${Math.round(h / 24)}d`;
}

// ── spawning ───────────────────────────────────────────────────────────────

/** GitHub repos for the picker: unarchived, matching every word of the query, recently
 *  pushed first; a name match beats an owner match. */
export function filterRepos(repos, query, limit = 50) {
  const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const scored = [];
  for (const r of repos ?? []) {
    if (r.archived) continue;
    const full = String(r.fullName ?? "").toLowerCase();
    if (!words.every((w) => full.includes(w))) continue;
    const name = String(r.name ?? "").toLowerCase();
    const score = words.length === 0 ? 0 : words.some((w) => name.startsWith(w)) ? 2 : words.some((w) => name.includes(w)) ? 1 : 0;
    scored.push({ r, score });
  }
  scored.sort((a, b) => b.score - a.score || String(b.r.pushedAt ?? "").localeCompare(String(a.r.pushedAt ?? "")));
  return scored.slice(0, limit).map((x) => x.r);
}

/** The `POST /v1/sandboxes` body for a repo. With an image source the server boots an
 *  existing prebuild of the branch (or of the repo, switched to the branch); `bake: false`
 *  makes the last resort a clone at boot, running `setup` in it, instead of a new prebuild. */
export function spawnRequest({ repo, branch, name, image, setup, orgId }) {
  const onDefault = !branch || branch === repo.defaultBranch;
  const body = {
    source: { image: image || DEFAULT_IMAGE },
    repo: {
      url: repo.cloneUrl,
      ...(onDefault ? {} : { branch }),
      bake: false,
      ...(setup?.length ? { setup } : {}),
    },
    metadata: { name: repo.name, repo: repo.fullName, ...(onDefault ? {} : { branch }) },
  };
  if (name?.trim()) body.annotations = { [NAME_ANNOTATION]: name.trim() };
  if (orgId) body.orgId = orgId;
  return body;
}

/** The org a spawn runs in, as the console picks it: the server's default, else your own. */
export function defaultOrgId(orgs) {
  return (orgs?.find((o) => o.default) ?? orgs?.find((o) => o.mine) ?? orgs?.[0])?.id ?? null;
}

/** The last line a job's log printed, for a progress line. */
export function lastLine(log) {
  const lines = String(log ?? "").split("\n").map((l) => l.replace(/\x1b\[[0-9;]*m/g, "").trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1].slice(0, 160) : null;
}

// ── the layout's Atelier block ─────────────────────────────────────────────

/** The nodes from the layout's root down to the block showing `mod` (without props), or null. */
export function dockPath(root, mod) {
  const walk = (node, path) => {
    if (!node || typeof node !== "object") return null;
    const here = [...path, node];
    if (node.type === "block" && node.content?.mod === mod && !node.content?.props?.view) return here;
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

/** An Atelier error body (`{error, message}`) or anything else → one line. */
export function errorMessage(status, text) {
  let message = "";
  try {
    const body = JSON.parse(text);
    message = body?.message || body?.error || "";
  } catch {
    message = String(text ?? "").trim().slice(0, 200);
  }
  if (status === 401) return "The server refused the token (401). Check or replace it.";
  if (status === 403) return message ? `Not allowed: ${message}` : "Not allowed (403)";
  return message ? `${message} (${status})` : `The server answered ${status}`;
}
