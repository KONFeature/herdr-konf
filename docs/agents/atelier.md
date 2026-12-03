# `atelier`

Our own mod (not a fork): Atelier sandboxes as Herdr machines. What it does for people is in `packages/atelier/RECIPE.md`. This file is how it works and what to keep.

## What is where

| File | What it does |
|---|---|
| `main.js` | Picks the view from `props().view`: none → `Panel`, `"server"` → `ServerDialog`, `"spawn"` → `SpawnDialog`. A `mod.open` copy (props `{overlay}` only) on a layout with an Atelier block runs `dockToggle()` and closes itself. |
| `panel.js` | The list, its polling, the row actions (`act()` runs one at a time per sandbox and reloads its server), and `sweep()`: detaching sandboxes destroyed elsewhere. |
| `server-dialog.js` | Add, edit, remove a server. Sign in (or an API key), then `/api/ssh-keys/connection` names it and its alias; it is saved, then ssh is checked (`ssh.js`) and fixed on request. |
| `auth.js` | The browser sign-in: discovery, `POST /oauth/register`, PKCE, the `LISTENER_PY` listener through `exec("python3")`, `cx.open_url`, the code exchange; `refresh`, `revoke`. |
| `ssh.js` | `sshStatus` (alias → gateway, key file, registered on the server), `setUpSsh` (`SSH_SETUP_SH`, the console's setup), `registerKey` (`POST /api/ssh-keys`, type `uploaded`). |
| `spawn-dialog.js` | Repo picker (`/api/github/repos`, `/api/github/repos/:owner/:name`), `POST /v1/sandboxes`, follows `/v1/jobs/:id/logs` and the sandbox, then attaches and opens. |
| `api.js` | The HTTP calls, with `Authorization: Bearer`: the OAuth access token (renewed by `bearer()`/`renew()`) or an `atl_` key. A 401 is `ApiError.signIn`. |
| `machines.js` | `hc machine ls/add/rm`, `ssh -G`, opening a space (pi from `knownAgents({on})`, else `command -v pi` there). |
| `store.js` | Servers in shared `atelier.servers`; credentials (a key string, or `{kind: "oauth", client, access, refresh, expires, token, revoke, resource, ...}`) in `<app home>/data/atelier/tokens.json` (dir 700, file 600), written compare-and-swap (`writeTextFile` with the text read). |
| `model.js` | The pure rules, tested by `model.test.mjs` (`node --test packages/atelier/`). |
| `ui.js` | Buttons, text fields, labels. Icons are `mods/workspace-chrome/*.svg` (shipped with Herdr) and `refresh.svg`. |

## Behavior to preserve

- **Tokens never go in shared state**: `shared.json` is mode 644. `localStorage` would be private (`data/<mod>/store*.json`, 600) but is keyed by props, so a dialog doesn't see the panel's.
- **Refresh tokens rotate, and a retired one presented again revokes the grant** (Atelier's rule; within 30 s of rotation it only answers `invalid_grant`). So: never keep a refresh token in memory across calls, read the file before renewing (`renew()`), one renewal per server per copy (`renewing`), store with `replaceCredential` (only if the file still holds the token renewed from). On `invalid_grant`, read the file again for 3 s (another copy may have won), then drop the credential: the panel shows Sign in.
- **A 401 with an OAuth credential renews once and retries** (an access token can be revoked alone). A 401 after that, or with a key, is signed out.
- **Register at each sign-in** (`registrationBody()`, redirect `http://127.0.0.1/callback`; the server accepts any loopback port). A client without a grant is swept after 30 days unused, so a stored client id could vanish; a fresh one never does.
- **The sign-in checks `state` and `iss`** (`callbackResult`), sends `resource={base}` and `scope=full` (the HTTP API; `mcp` would be refused there). Signing in again or removing a server revokes the old grant (`auth.revoke`, refresh token).
- **The listener** only answers its own `state` (also `/cancel`), writes its port to `data/atelier/signin-<state>.port` (the mod polls it; exec returns only at the end), gives up after 300 s, and removes the file. `session.cancel()` (Cancel, closing the dialog) stops it.
- **The server dialog saves before the ssh check**: closing a dialog cancels its task, and the browser round trip is where people click elsewhere. The panel shows the same ssh warning and fix.
- **`SSH_SETUP_SH` mirrors the console's `posixScript`** (`apps/console/src/lib/ssh-setup.ts` in Atelier): same folder, files and Include line. It keeps an existing key. A key generated here has no passphrase, like the console's.
- **A sandbox's machine is found by its target** (`<id>@<alias>`, `attachments()`), not its name: people can rename machines in Herdr's settings.
- **Pause and Destroy detach first.** Herdr reconnects to known machines, and an ssh connection to the gateway resumes a paused sandbox (seen: back to running ~20 s after an API pause). Detaching (`hc machine rm`) leaves the core, its spaces and terminals in the sandbox; adding it again brings the spaces back.
- **A sandbox destroyed elsewhere is detached by `sweep()`** (`detachGone` in `model.js`): every 60 s, hidden too (a copy lives while its block is in the layout, from its first showing), skipped when `machines()` has no remote machine. Only machines of saved servers that `hc machine ls` doesn't show `connected` are looked up, and only a 404 detaches: Atelier answers it for a sandbox you can no longer reach too, and its ssh refuses those. 401, network errors and 5xx leave the machine. A sandbox busy in the panel is skipped. `detach()` returns whether hc removed it, so two copies sweeping notify once.
- **Open always lists machines fresh** before `hc machine add`, and waits for Herdr to read the machine's layout (`machines()[i].layout` not `loading`) before deciding there is no space, else it would make a second one.
- **`hc machine add` runs through `exec("hc")`** with a 4 minute timeout: `hc()` has no timeout option and a first `--install` copies ~9 MB.
- **Polling only while shown**: the panel copy stays alive hidden in the stack. `shown()` walks `layout()` (`dockShown()`) and reads `window()?.visible`. A server whose `url|alias` changed reloads on the next 3 s tick, once (`entry.tried`).
- **A closed copy cancels its tasks.** The panel lives in the layout, so its actions finish. A dialog's work stops when it closes: the spawn dialog says the sandbox keeps booting server-side.
- **Spawn sends `repo.bake: false`**: with an image source the server still prefers a prebuild of the branch, then one of the repo switched to the branch; `bake: false` only replaces the last resort (a new prebuild) by a clone at boot. `metadata {name, repo, branch?}` is what the console's repo card sends.
- **The folder**: `GET /v1/sandboxes/:id` has `bootedFrom.repoHeads` (clone paths), the list has `repos` only; `sandboxView()` takes the first, else `/home/dev/<repo name>`, else `/home/dev`.
- **`workspace.panels`**: the docked copy adds its block id once, as Power Tools' `project-search` does, so `tabs-names` restores it per space. This repository's `tabs-names` fork draws the tab bar's Atelier button from the same block (`docs/agents/tabs-names.md`).
- **No single command shows a panel tab** (`layout.select` and `layout.show` on the child leave the column hidden), hence `mod.open` + `dockToggle()`.

## Tried and not tried (detaching destroyed sandboxes)

- Seen live before the sweep existed: a sandbox destroyed from the console leaves its machine `unreachable` (target `<id>@<alias>`), and Herdr reports `Permission denied` from the gateway until it's removed.
- `detachGone` run from a throwaway mod with the real lookup and `hc`, on made-up machine names for two destroyed sandboxes: both servers answered 404, `hc` didn't know the names, nothing was reported. Unit tests cover 200, 401, 0, 502, a race and a busy sandbox.
- Not seen: the notification, or the sweep itself removing a machine. One was removed within a minute of its sandbox's destroy, but it may have been the panel's own Destroy.

## Tried and not tried (sign-in)

- Live against a production Atelier 3.2: sign-in through the dialog (consent, Allow, saved with a `full` token, ssh `ok`), every route the mod calls answering 200 with the access token (GitHub repos included), and a renewal (new access and refresh token stored).
- Against a fake server (`python3`, throwaway mods since removed): renewal before expiry, 401 → renew → retry, one renewal for two calls at once, another copy's renewal picked up, a retired refresh token → signed out and the credential dropped, cancel, a wrong `iss`, a declined consent, a server without OAuth; the panel's ssh warning and Signed out states (`herdr-app shot`).
- Unit tests run the real listener (`python3`) and `SSH_SETUP_SH` (in a temporary `HOME`, checked with `ssh -G`).
- Not tried: the dialog's waiting state on screen (Copy link, Cancel), **Set up ssh** and **Add this computer's key** on a real server and `~/.ssh`, an API-key server through the dialog, Linux.

## Tried and not tried (sandboxes)

- Tried live against a production Atelier server (driven from throwaway mods, then removed): the panel lists sandboxes with repo, branch, idle countdown and `attached`/`open`; Open on a running sandbox makes a space in its repo folder with pi, which reports `idle`; Pause (detach + API) stays paused; Open on the paused sandbox resumes, attaches and selects its space again; `mod.open atelier` shows the docked tab; both dialogs render (`herdr-app shot`).
- Not tried by hand: clicks, typing and hovers (row expand, buttons, the Mine/All switch, picking a repo and a branch, saving or removing a server through the dialog), a whole spawn through the dialog, a dialog over the panel when it is itself a dialog, a server without an ssh gateway, and Linux (`xdg-open`).
