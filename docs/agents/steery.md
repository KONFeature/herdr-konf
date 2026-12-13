# `steery`

Our own mod (not a fork): Steery's control panel, and a one-click way into the sessions Steery runs on this computer. What it does for people is in `packages/steery/RECIPE.md`. This file is how it works and what to keep.

## What is where

| File | What it does |
|---|---|
| `main.js` | A `mod.open` copy (props `{overlay}`) on a layout with a Steery block runs `dockToggle()` and closes itself. Else it draws `Panel`. |
| `panel.js` | Polling, the list, the row buttons. `open()` runs the plan `openPlan()` picks. `leaders()` reads the process groups of held pids (`ps -o pid=,pgid=`). |
| `api.js` | `GET /v1/workspaces`, `/v1/sessions`, `/v1/cards?status=open` with the panel's key as Bearer. `connect()` runs `steery --url <server> keys put --name "Herdr panel"`. `disconnect()` forgets the key and returns the revoke command. |
| `store.js` | The key, `{server, id, parent, secret}`, in `<app home>/data/steery/key.json` (dir 700, file 600). |
| `model.js` | The pure rules, tested by `model.test.mjs`: `groupSessions`, `sessionView`, `cardView`, `openPlan`, `runCommand`, `openUrl`, the dock helpers. |
| `ui.js` | Buttons and the spinner. Icons: `mods/workspace-chrome/*.svg` (shipped with Herdr), `ship-wheel.svg`, `refresh.svg`, `external-link.svg`. |

## How Steery runs a dispatched pi session

Seen live on Steery 7.1.612 with pi 1.10:

1. The machine's runtime (`steery run`) starts `steery launch <turn dir>`, which runs `pi --mode rpc --model … --thinking …` headless, in a worktree under `~/.pi/wt/<id>/<repo>`.
2. While that run holds the session, the API row has `attached.owned: true` and `open.target.command` (`cd '<folder>' && pi --session <id>`).
3. The run exits within about 30 s of its turn's end. `owned` goes away; `open.target` stays the command.
4. A pi TUI opened on the session then reports through Steery's pi extension: `open.target` becomes `{held: <pi pid>}` and `attached.busy: true`.

## Behavior to preserve

- **The CLI cuts rows for models.** `steery sessions list/get` gives agents `{id, harness, topic, standing, progress, …}` only; `open`, `attached`, `key`, `cwd` and `handover` come only from the HTTP API. Hence a key of the panel's own.
- **`key.parent` is this computer.** The CLI runs as the machine's key, which makes child keys. A session is here when `open.machine === parent`. A key made by a signed-in person has no parent: then nothing is here, and rows offer **Copy command**.
- **Only a person revokes a key.** `DELETE /v1/keys/<id>` with the key itself answers 403, and `steery keys delete` asks the person to sign in (it raises a sign-in card and prints a device link). So Disconnect runs it in a Herdr tab.
- **Never open a tab while `attached.owned`.** That tab loads the session once and never sees the run's next entries; Steery doesn't count it as holding the session (its `open` stays the command), and typing in it would branch the history. `openPlan` returns `running`: **Open in Steery** first, **Open in Herdr** off.
- **The command runs as written**, through `sh -c` (`runArgv`). Steery says surfaces never build it.
- **A held pid maps to a terminal by process group.** Herdr runs `argv` as a job of the person's interactive shell, so a terminal's `foreground.pid` is `sh`, the group leader, and pi is its child. `openPlan` matches the held pid or its group (`pgids`).
- **A tab the panel opened is found by its command** (`foreground.argv` equal to `runArgv(command)`) before Steery reports it held: pi may wait on its folder-trust question for a while. `OPENING_MS` only covers the moment before Herdr lists the new terminal.
- **`space.new` gets `machine: ""`.** From a click, Herdr's default is the focused space's machine.
- **Cards**: the panel lists open cards with `inbox_shows` (Steery's rule for every Inbox) and opens them in Steery, where people answer them.
- **Links**: a Steery address (`steery://<kind>/<id>?workspace=…`) opens as `<server>/open/<kind>/<id>?workspace=…`, Steery's page that opens the app (the `steery://` scheme) or offers the web.
- **Polling only while shown** (`shown()`: the window and the block), every 5 s; workspaces every 5 minutes.

## Tried and not tried

- Tried live against steery.dev, through throwaway mods that ran the real `api.js` / `model.js` in Herdr: Connect (key made, parent = this machine, file 600 in a 700 folder), the list (groups, terminal icon on sessions held by Herdr tabs), the expanded rows (`herdr-app shot`, rows forced open in a synced copy).
- Tried live with a dispatched probe session: a tab opened during Steery's run (frozen copy, `open` stayed the command, which is why `running` exists); a tab opened after the run (pi resumed the whole conversation, Steery reported `held`, the row showed the terminal icon through the process group).
- Not tried by hand (pointer): clicks, double-clicks, the workspace switch, the Parked fold, Connect and Disconnect through their buttons, Open in Steery, Copy command. Not tried: several workspaces, Linux.
