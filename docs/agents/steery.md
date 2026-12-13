# `steery`

Our own mod (not a fork): Steery's control panel, a one-click way into the sessions Steery runs on this computer, a live Watch tab per session, and the person's words and snoozes. What it does for people is in `packages/steery/RECIPE.md`. This file is how it works and what to keep.

## What is where

| File | What it does |
|---|---|
| `main.js` | `props.watch`: a Watch tab (`Watch`). A `mod.open` copy (props `{overlay}`) on a layout with a Steery block runs `dockToggle()` and closes itself. Else it draws `Panel`. |
| `panel.js` | The list, polling, the event stream's reader, notifications, `steery.asks`, `needs.json`, the row buttons, snooze. Only the layout's copy (`dock`) keeps the stream, notifies and writes for others. |
| `watch.js` | A Watch tab: one session's conversation (`sessions.get`), its header and buttons, a composer aimed at it. Reads the stream the panel keeps. |
| `composer.js` | The words box: `sessions.steer` with a target, else a judged throw (`deciding` → `held` → Send / Withdraw). |
| `person.js` | `PersonAction.start`: one person request at a time (busy at once, so a double press sends once); on no sign-in, `steery login`, opens its page, waits, runs the same request again. Draws its own bar. |
| `opener.js` | What Open does (`openPlan`) and doing it, the Watch tab (`watch()`), Steery links, process groups of held pids. |
| `stream.js` | `GET /v1/events` through a background `curl` (`<run>.sse` under `data/steery/events/`, `current.json` names the run and workspace); `Follower` reads it, each event once, for the panel and each Watch tab. |
| `api.js` | The HTTP calls with the panel's key; `asPerson()` with the person's sign-in; `connect()`, `disconnect()`, `signIn()`. |
| `store.js` | `data/steery/` (700): `key.json` (600), `needs.json` (600, written beside and moved in place) for the Pi extension. |
| `model.js` | The pure rules, tested by `model.test.mjs`: groups, rows, `openPlan`, SSE parsing, `needsHere`, usage, links, snooze choices, `conversation`, `personRequests`, `personToken`, the dock helpers. |
| `ui.js` | Buttons and the spinner. Icons: `mods/workspace-chrome/*.svg` (shipped with Herdr), `ship-wheel.svg`, `refresh.svg`, `external-link.svg`. |

## How Steery runs a dispatched pi session

Seen live on Steery 7.1.612 with pi 1.10:

1. The machine's runtime (`steery run`) starts `steery launch <turn dir>`, which runs `pi --mode rpc --model … --thinking …` headless, in a worktree under `~/.pi/wt/<id>/<repo>`.
2. While that run holds the session, the API row has `attached.owned: true` and `open.target.command` (`cd '<folder>' && pi --session <id>`).
3. The run exits within about 30 s of its turn's end. `owned` goes away; `open.target` stays the command.
4. A pi TUI opened on the session then reports through Steery's pi extension: `open.target` becomes `{held: <pi pid>}` and `attached.busy: true`.

## What the panel's key may do (Steery 7.1.612)

| Call | Panel key | Why it matters |
|---|---|---|
| `GET /v1/sessions`, `/sessions/get`, `/cards`, `/tags`, `/usage`, `/workspaces`, `/events` (stream) | yes | The panel and Watch read with it. |
| `sessions.steer`, `sessions.snooze`, `sessions.links`, `sessions.bundles`, `throws.list` | 403 "is your person's" | Only with the person's sign-in. Links and Steery's subject bundles are not used. |
| `steery throws put` from this machine's CLI, with no person signed in | **accepted, as an agent** | Without `session` it started a new session at once, on a machine Steery chose, with no judge. Never send the person's words this way. |

## Behavior to preserve

- **The person's actions use the person's sign-in, over HTTP.** `asPerson` reads the token `steery login` keeps in `~/.config/steery/bearer.json` (`{server, access_token, expires_at}`, 10 minutes) and calls the API with it; none, expired or 401 → `SignInNeeded` → `steery login --no-browser --wait-secs 0` prints `{sign_in:{code,url}}` (exit 2), the page opens, `--wait-secs 30` again until exit 0. Never route these through the CLI's own credential choice (the row above).
- **A retry is the same action.** The request (with its `throw` and `attempt` ids) is made once and sent again after the sign-in.
- **The CLI cuts rows for models.** `steery sessions list/get` gives agents `{id, harness, topic, standing, progress, …}` only; `open`, `attached`, `key`, `cwd` come only from the HTTP API. Hence a key of the panel's own.
- **`key.parent` is this computer.** The CLI runs as the machine's key, which makes child keys. A session is here when `open.machine === parent` (and `key === parent` for `needs.json`). A key made by a signed-in person has no parent: then nothing is here.
- **Only a person revokes a key.** `DELETE /v1/keys/<id>` with the key itself answers 403, and `steery keys delete` asks for a sign-in. So Disconnect runs it in a Herdr tab.
- **Never open a tab while `attached.owned`.** That tab loads the session once and never sees the run's next entries; Steery doesn't count it as holding the session, and typing in it would branch the history. `openPlan` returns `running`: **Watch** first, **Open in Herdr** off.
- **The command runs as written**, through `sh -c` (`runArgv`). A held pid maps to a terminal by process group (Herdr's `foreground.pid` is the `sh` job leader). A tab the panel opened is found by its command before Steery reports it held.
- **`space.new` gets `machine: ""`.** From a click, Herdr's default is the focused space's machine.
- **One stream, one writer.** Only the layout's copy starts or restarts `curl` (dead, another workspace, past 256 KB); a new run starts at Steery's newest event, so the panel reads everything once after it. Each run's files carry its id, and a run writes its `.exit` only while its `.pid` is there, so a killed run never ends the next one or leaves a file behind. Each reader is a `Follower` with its own offset.
- **`moved` names rows to read again** (`GET /v1/sessions?ids=…`, repeated `ids`); an id that comes back without a row is gone (`mergeSessions`). A full read still runs every 30 s shown, 60 s hidden.
- **Each request notifies once**: `steery.notified` (shared, newest 200 ids). While the panel shows, new ones are only marked. At most 3 notifications at once, then one summary. A notification's click runs `steery.ask:<id>`, which the layout's copy reads with `nextCommand()`.
- **`needs.json` is the Pi extension's only input**, `{at, sessions:{external_id: label}}`, written on change and every 30 s, whole (a half-read file would unblock pi for a poll); the extension ignores it past 90 s. Disconnect, here or from another copy, removes it.
- **Watch tabs are found by name**: Herdr gives no mod pane's props, so a Watch tab is named `<topic> · <first 4 of the id>` (two sessions can share a topic), and `watchPane` looks for a `steery` pane in a tab of that name.
- **Cards**: the panel lists open cards with `inbox_shows` and opens them in Steery, where people answer them (an answer needs a signed response).
- **Links**: a Steery address (`steery://<kind>/<id>?workspace=…`) opens as `<server>/open/<kind>/<id>?workspace=…`.

## Tried and not tried

- Tried live against steery.dev: Connect; the list in both groupings; the expanded row with Snooze's choices; the usage footer; the tab bar count (2 open requests); the event stream (`moved` events in `<run>.sse`); `needs.json` naming a `needs_human` session here; a Watch tab on that session (`tab.new {mod, props}`); that session opened in a Herdr tab with `pi --session`, after which `hc get` showed `blocked` with `Steery: <its request>`; `steery.ping` reached the panel through `herdr-app do`.
- Tried live with a dispatched probe session: a tab opened during Steery's run (frozen copy), and after it (pi resumed the whole conversation, Steery reported `held`, the row showed the terminal icon).
- Not tried: sending words and snoozing (they need the person's sign-in in the browser), the sign-in wait, a notification appearing and its click, the stream's restart past 256 KB. Not tried by hand (pointer): clicks, double-clicks, typing in the boxes. Not tried: several workspaces, Linux.
