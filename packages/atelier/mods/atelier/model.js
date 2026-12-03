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

/** The alias to suggest: the server's own when it named one (servers before the setting
 *  don't, and `atelier` is its default), else `atelier-<name>`. */
export function suggestedAlias(connection, name) {
  const own = connection?.alias;
  if (own && own !== "atelier") return own;
  return name ? `atelier-${name}` : own || "atelier";
}

const GENERIC_LABELS = new Set(["atelier", "www", "app", "console", "ssh", "api"]);

/** A short name for a new server: its alias's end (`atelier-work` → `work`), else the
 *  host's own name (`atelier.acme.dev` → `acme`); `-2`, `-3`… when taken. */
export function suggestedName(connection, url, taken = []) {
  const clean = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 13);
  let base = "";
  const alias = connection?.alias?.match(/^atelier[-_.](.+)$/i)?.[1];
  if (alias) base = clean(alias);
  if (!base) {
    const host = String(url ?? "").replace(/^[a-z]+:\/\//i, "").split(/[/:]/)[0];
    const labels = /^[\d.]+$/.test(host) || host === "localhost" ? [] : host.split(".").slice(0, -1).filter((l) => !GENERIC_LABELS.has(l));
    base = clean(labels.at(-1)) || "atelier";
  }
  let name = base;
  for (let i = 2; taken.includes(name); i++) name = `${base}-${i}`;
  return name;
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

/** Machines of saved servers that aren't connected. A sandbox destroyed elsewhere (the
 *  console, the MCP) leaves its machine unreachable, and Herdr keeps trying it. */
export function disconnectedSandboxes(machines, servers) {
  const byAlias = new Map(servers.map((s) => [s.alias, s]));
  const out = [];
  for (const m of machines ?? []) {
    if (m.state === "connected") continue;
    const t = parseTarget(m.target);
    const server = t && byAlias.get(t.alias);
    if (server) out.push({ server, sandboxId: t.sandboxId, machine: m.name });
  }
  return out;
}

/** Detaches the machines whose sandbox their server no longer has, and returns them.
 *  Only a 404 counts: Atelier answers it for a sandbox you can no longer reach too, and its
 *  ssh refuses those as well. A sign-in problem, a network error or a 5xx leaves the
 *  machine. `lookup(server, id)` rejects with `{ status }`; `detach(name)` says whether it
 *  removed one (another copy may have); `skip(candidate)` leaves a sandbox being worked on. */
export async function detachGone(machines, servers, { lookup, detach, skip = () => false }) {
  const done = [];
  for (const c of disconnectedSandboxes(machines, servers)) {
    if (skip(c)) continue;
    const gone = await lookup(c.server, c.sandboxId).then(() => false, (e) => e?.status === 404);
    if (gone && (await detach(c.machine))) done.push(c);
  }
  return done;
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

// ── signing in (OAuth 2.1: authorization code, PKCE, a loopback redirect) ────────

export const REDIRECT_PATH = "/callback";

/** What `POST /oauth/register` gets: a public native client whose redirect is any port of
 *  127.0.0.1 (the server allows another port than the registered one for loopback). */
export function registrationBody() {
  return {
    client_name: "Herdr",
    client_uri: "https://github.com/KONFeature/herdr-konf",
    redirect_uris: [`http://127.0.0.1${REDIRECT_PATH}`],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    application_type: "native",
    software_id: "herdr-atelier",
  };
}

/** Base64 → base64url without padding (PKCE, state). */
export const base64url = (b64) => String(b64).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The discovery documents → the endpoints the mod uses, or an error line. */
export function oauthEndpoints(resourceDoc, serverDoc, url) {
  const s = serverDoc ?? {};
  if (!s.authorization_endpoint || !s.token_endpoint) return { error: "This server has no browser sign-in (Atelier 3.2 added it). Use an API key." };
  if (!s.registration_endpoint) return { error: "This server doesn't let apps register (no registration endpoint). Use an API key." };
  if (s.code_challenge_methods_supported && !s.code_challenge_methods_supported.includes("S256")) return { error: "This server's sign-in lacks PKCE S256." };
  return {
    issuer: s.issuer ?? url,
    resource: resourceDoc?.resource ?? url,
    authorize: s.authorization_endpoint,
    token: s.token_endpoint,
    register: s.registration_endpoint,
    revoke: s.revocation_endpoint ?? null,
  };
}

/** The page the browser opens. The HTTP API is the server's root resource, `full` scope. */
export function authorizeUrl(endpoints, { clientId, redirectUri, state, challenge }) {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "full",
    resource: endpoints.resource,
  });
  return `${endpoints.authorize}${endpoints.authorize.includes("?") ? "&" : "?"}${q}`;
}

/** What the loopback listener caught (the redirect's query) → `{ code }`, `{ cancelled }`
 *  or `{ error }`. The state must be ours and the issuer the server's (RFC 9207). */
export function callbackResult(query, { state, issuer }) {
  if (!query || query.error === "timeout") return { error: "No answer from the browser in 5 minutes. Try again." };
  if (query.error === "cancelled") return { cancelled: true };
  if (query.state !== state) return { error: "The browser answered another sign-in. Try again." };
  if (query.iss && issuer && query.iss !== issuer) return { error: `The answer came from ${query.iss}, not ${issuer}.` };
  if (query.error === "access_denied") return { error: "Declined in the browser." };
  if (query.error) return { error: query.error_description || query.error };
  if (!query.code) return { error: "The browser came back without a code." };
  return { code: query.code };
}

export const isOAuth = (cred) => Boolean(cred && typeof cred === "object" && cred.kind === "oauth");

/** A token answer → the credential the mod stores (`expires` in ms). A refresh answer
 *  without a refresh token keeps the old one. */
export function tokenRecord(base, response, now = Date.now()) {
  const r = response ?? {};
  if (!r.access_token) throw new Error("The server answered without a token");
  return {
    kind: "oauth",
    client: base.client,
    issuer: base.issuer,
    resource: base.resource,
    token: base.token,
    revoke: base.revoke ?? null,
    access: r.access_token,
    refresh: r.refresh_token ?? base.refresh ?? null,
    scope: r.scope ?? base.scope ?? "full",
    expires: now + (Number(r.expires_in) > 0 ? Number(r.expires_in) : 3600) * 1000,
  };
}

/** Whether the access token is (nearly) expired: renew a minute early. */
export const needsRefresh = (cred, now = Date.now(), margin = 60000) => isOAuth(cred) && !(cred.expires - now > margin);

/** An OAuth error answer (`{error, error_description}`) → `{ code, message }`. */
export function oauthError(status, text) {
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {}
  const code = typeof body?.error === "string" ? body.error : null;
  const message = body?.error_description || code || String(text ?? "").trim().slice(0, 160) || `The server answered ${status}`;
  return { code, message };
}

/** A Python program: listens once on 127.0.0.1 (a free port, written to argv[2]) for the
 *  browser's redirect carrying argv[1] as its state, answers it with a short page and
 *  prints the query as JSON. `/cancel?state=…` stops it; so does argv[3] seconds. */
export const LISTENER_PY = String.raw`
import html, http.server, json, os, sys, time, urllib.parse
state, portfile, deadline = sys.argv[1], sys.argv[2], time.time() + float(sys.argv[3])
result = {}
PAGE = '<!doctype html><meta charset=utf-8><title>Herdr</title><body style="font:15px system-ui,sans-serif;margin:18vh auto;max-width:30em;padding:0 1em"><h2>%s</h2><p>%s</p>'
class H(http.server.BaseHTTPRequestHandler):
    timeout = 5
    def log_message(self, *a): pass
    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        if q.get("state") != state:
            return self.page(404, "Not found", "")
        if u.path == "/cancel":
            result.update(error="cancelled")
            return self.page(200, "Cancelled", "")
        if u.path == "/callback":
            result.update(q)
            if "code" in q:
                return self.page(200, "Signed in", "Herdr has it. You can close this tab.")
            return self.page(200, "Not signed in", q.get("error_description") or q.get("error") or "")
        self.page(404, "Not found", "")
    def page(self, code, title, text):
        body = (PAGE % (html.escape(title), html.escape(text))).encode()
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)
srv = http.server.HTTPServer(("127.0.0.1", 0), H)
srv.timeout = 1
with open(portfile + ".tmp", "w") as f:
    f.write(str(srv.server_address[1]))
os.replace(portfile + ".tmp", portfile)
while not result and time.time() < deadline:
    srv.handle_request()
try:
    os.remove(portfile)
except OSError:
    pass
print(json.dumps(result or {"error": "timeout"}))
`;

// ── ssh: the setup the console's Settings › SSH keys writes ───────────────────

/** `known_hosts` lines pinning the gateway's keys (`[host]:port` off port 22). */
export function knownHostsLines(connection) {
  const host = Number(connection.port) === 22 ? connection.host : `[${connection.host}]:${connection.port}`;
  return (connection.hostKeys ?? []).map((key) => `${host} ${key}`);
}

/** A POSIX sh program writing ~/.ssh/<alias>/ as the console's setup does (a key, unless
 *  one is there, known_hosts, a `Host <alias>` config) and one `Include` line at the top of
 *  ~/.ssh/config (the old file kept as ~/.ssh/<alias>/config.backup).
 *  Arguments: alias, host, port, known_hosts text, key comment. */
export const SSH_SETUP_SH = String.raw`set -eu
alias="$1" host="$2" port="$3" known="$4" comment="$5"
dir="$HOME/.ssh/$alias"
mkdir -p "$dir" && chmod 700 "$HOME/.ssh" "$dir"
[ -f "$dir/id_ed25519" ] || ssh-keygen -q -t ed25519 -N "" -C "$comment" -f "$dir/id_ed25519"
printf '%s\n' "$known" > "$dir/known_hosts"
printf '%s\n' "Host $alias" "  HostName $host" "  Port $port" "  IdentityFile ~/.ssh/$alias/id_ed25519" \
  "  IdentitiesOnly yes" "  UserKnownHostsFile ~/.ssh/$alias/known_hosts" "  StrictHostKeyChecking yes" > "$dir/config"
touch "$HOME/.ssh/config" && chmod 600 "$HOME/.ssh/config"
inc="Include ~/.ssh/$alias/config"
if ! grep -qxF "$inc" "$HOME/.ssh/config"; then
  cp "$HOME/.ssh/config" "$dir/config.backup"
  { printf '%s\n\n' "$inc"; cat "$dir/config.backup"; } > "$HOME/.ssh/config"
fi
`;

/** `ssh-keygen -l` output → `SHA256:…`, the form the server lists. */
export function parseFingerprint(stdout) {
  return String(stdout ?? "").match(/\bSHA256:[A-Za-z0-9+/]+/)?.[0] ?? null;
}

/** Whether one of the server's keys (`GET /api/ssh-keys`) is this one and still valid. */
export function keyRegistered(keys, fingerprint, now = Date.now()) {
  return (keys ?? []).some((k) => k.fingerprint === fingerprint && (!k.expiresAt || Date.parse(k.expiresAt) > now));
}

/** One line for each ssh state the panel and the dialog show (`ok` shows nothing). */
export function sshProblem(status, server) {
  const alias = status?.alias ?? server?.alias;
  switch (status?.state) {
    case "no-gateway": return { text: "This server has no ssh gateway (it runs in local mode), so its sandboxes can't be opened here." };
    case "no-host": return { text: `ssh ${alias} doesn't reach this server's gateway yet.`, fix: "setup" };
    case "elsewhere": return { text: `ssh ${alias} goes to ${status.resolved?.hostname}:${status.resolved?.port}, not this server's gateway (${status.host}:${status.port}).`, fix: "setup" };
    case "no-key": return { text: `ssh ${alias} uses ${status.keyPath}, which isn't there.`, fix: "setup" };
    case "unregistered": return { text: `This computer's key for ${alias} (${status.keyPath}) isn't one of your SSH keys on this server.`, fix: "register" };
    default: return null;
  }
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
  if (status === 401) return "Signed out: the server refused the token.";
  if (status === 403) return message ? `Not allowed: ${message}` : "Not allowed (403)";
  return message ? `${message} (${status})` : `The server answered ${status}`;
}
