# `atelier`

Our own mod (not a fork): Atelier sandboxes as Herdr machines. What it does for people is in `packages/atelier/RECIPE.md`. This file is how it works and what to keep.

## What is where

| File | What it does |
|---|---|
| `main.js` | Picks the view from `props().view`: none → `Panel`, `"server"` → `ServerDialog`, `"spawn"` → `SpawnDialog`. A `mod.open` copy (props `{overlay}` only) on a layout with an Atelier block runs `dockToggle()` and closes itself. |
| `panel.js` | The list, its polling, the row actions (`act()` runs one at a time per sandbox and reloads its server). |
| `server-dialog.js` | Add, edit, remove a server. Saving reads `/api/ssh-keys/connection` with the key, then `ssh -G <alias>`. |
| `spawn-dialog.js` | Repo picker (`/api/github/repos`, `/api/github/repos/:owner/:name`), `POST /v1/sandboxes`, follows `/v1/jobs/:id/logs` and the sandbox, then attaches and opens. |
| `api.js` | The HTTP calls. Every one sends `Authorization: Bearer <token>`. |
| `machines.js` | `hc machine ls/add/rm`, `ssh -G`, opening a space (pi from `knownAgents({on})`, else `command -v pi` there). |
| `store.js` | Servers in shared `atelier.servers`; tokens in `<app home>/data/atelier/tokens.json` (dir 700, file 600). |
| `model.js` | The pure rules, tested by `model.test.mjs` (`node --test packages/atelier/`). |
| `ui.js` | Buttons, text fields, labels. Icons are `mods/workspace-chrome/*.svg` (shipped with Herdr) and `refresh.svg`. |

## Behavior to preserve

- **Tokens never go in shared state**: `shared.json` is mode 644. `localStorage` would be private (`data/<mod>/store*.json`, 600) but is keyed by props, so a dialog doesn't see the panel's.
- **A sandbox's machine is found by its target** (`<id>@<alias>`, `attachments()`), not its name: people can rename machines in Herdr's settings.
- **Pause and Destroy detach first.** Herdr reconnects to known machines, and an ssh connection to the gateway resumes a paused sandbox (seen: back to running ~20 s after an API pause). Detaching (`hc machine rm`) leaves the core, its spaces and terminals in the sandbox; adding it again brings the spaces back.
- **Open always lists machines fresh** before `hc machine add`, and waits for Herdr to read the machine's layout (`machines()[i].layout` not `loading`) before deciding there is no space, else it would make a second one.
- **`hc machine add` runs through `exec("hc")`** with a 4 minute timeout: `hc()` has no timeout option and a first `--install` copies ~9 MB.
- **Polling only while shown**: the panel copy stays alive hidden in the stack. `shown()` walks `layout()` (`dockShown()`) and reads `window()?.visible`. A server whose `url|alias` changed reloads on the next 3 s tick, once (`entry.tried`).
- **A closed copy cancels its tasks.** The panel lives in the layout, so its actions finish. A dialog's work stops when it closes: the spawn dialog says the sandbox keeps booting server-side.
- **Spawn sends `repo.bake: false`**: with an image source the server still prefers a prebuild of the branch, then one of the repo switched to the branch; `bake: false` only replaces the last resort (a new prebuild) by a clone at boot. `metadata {name, repo, branch?}` is what the console's repo card sends.
- **The folder**: `GET /v1/sandboxes/:id` has `bootedFrom.repoHeads` (clone paths), the list has `repos` only; `sandboxView()` takes the first, else `/home/dev/<repo name>`, else `/home/dev`.
- **`workspace.panels`**: the docked copy adds its block id once, as Power Tools' `project-search` does, so `tabs-names` restores it per space.
- **No single command shows a panel tab** (`layout.select` and `layout.show` on the child leave the column hidden), hence `mod.open` + `dockToggle()`.

## Tried and not tried

- Tried live against a production Atelier server (driven from throwaway mods, then removed): the panel lists sandboxes with repo, branch, idle countdown and `attached`/`open`; Open on a running sandbox makes a space in its repo folder with pi, which reports `idle`; Pause (detach + API) stays paused; Open on the paused sandbox resumes, attaches and selects its space again; `mod.open atelier` shows the docked tab; both dialogs render (`herdr-app shot`).
- Not tried by hand: clicks, typing and hovers (row expand, buttons, the Mine/All switch, picking a repo and a branch, saving or removing a server through the dialog), a whole spawn through the dialog, a dialog over the panel when it is itself a dialog, a server without an ssh gateway, and Linux (`xdg-open`).
