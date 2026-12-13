# Steery

[Steery](https://steery.dev)'s control panel in a Herdr side panel: the requests that wait on you, and your workspace's sessions by what they do now. A session on this computer opens in Herdr in one click, including the headless `pi` sessions that Steery dispatched.

## What you see

A panel, **Steery**. A 40px header: a ship's wheel, *Steery*, the workspace's name when your key reaches several (click it for the next one), reload (a spinner while it loads) and **Open Steery** (the dashboard in the browser). Under it:

- **Asks you**: the open requests your Steery Inbox shows. Each row has the request, the session and machine it came from, and its age. Click one to answer it in Steery.
- The sessions, in groups: **Needs you** (waiting on a person, or failed), **Working**, **Waiting**, **Quiet** and **Parked** (folded; click its title). Each row has a dot in the group's color, the session's title, its chapter (and its machine when it is another one), its age, and a terminal icon when a Herdr tab runs it.

Click a row for its newest line and its buttons. Double-click does the first button.

| The session | First button | What it does |
|---|---|---|
| A Herdr tab runs it | **Show in Herdr** | Shows that tab. |
| Nothing runs it, on this computer | **Open in Herdr** | Runs the command Steery gives (`cd <folder> && pi --session <id>`) in a new tab: in the space of that folder, else a new space. |
| Steery's own run works in it (a dispatched `pi --mode rpc`) | **Open in Steery** | Shows the run in Steery. **Open in Herdr** waits until the run stops. |
| Another machine has it | **Copy command** | Copies the command to run there. |
| A terminal outside Herdr runs it | (none) | **Open in Herdr** is off, with the reason. |

**Open in Steery** is on every row.

## Connecting

The panel asks once. **Connect** runs `steery keys put --name "Herdr panel"` on this computer. Steery's command line runs as this machine, so the key is a child of this machine's key: it reads what you read, and its parent tells the panel which sessions are on this computer. The key stays in `<app home>/data/steery/key.json`, mode 600 in a 700 folder.

**Disconnect** (bottom of the panel) forgets the key and opens a tab with `steery keys delete --id <key>`. Only a person revokes a key, so that command shows a sign-in link first.

## Built from

Install `mods/steery/` and put a block for it in your layout. This repository's `herdr-konf` layout has it as the `steery` child of the right panel's stack, beside Files, Git, Search, Atelier and LibreChat:

```json
{ "id": "steery", "type": "block", "content": { "mod": "steery" } }
```

`keys.json` binds `cmd-shift-s` to `mod.open:steery` (palette: **Steery Sessions**). It shows the panel, and hides it when it shows. On a layout without a Steery block it opens the panel as a dialog. With this repository's [`tabs-names`](../tabs-names/RECIPE.md), the tab bar has a **Steery** button too.

- The data comes from Steery's HTTP API: `GET /v1/workspaces`, `/v1/sessions` (Steery's default list: unparked, and parked in the last three days) and `/v1/cards?status=open`, every 5 seconds while the panel shows.
- How a session opens is Steery's `open`, as the machine that holds the session reported it: a command, the pid of the process that holds it, or a link. The panel runs the command as written (`sh -c`).
- The panel adds its block's id to the shared `workspace.panels` list, so the tab bar brings it back with its space.
- `model.js` holds the pure rules (groups, rows, what Open does, the layout toggle), with `model.test.mjs`.

## Watch out

- It needs Steery's command line, set up on this computer (`steery setup`), for **Connect**.
- pi asks to trust a folder it has not seen. Steery's worktrees (`~/.pi/wt/…`) are new folders, so a dispatched session often opens on that question.
- A tab opened while Steery's own run works in the session would load the session once and miss the run's next steps. That is why **Open in Herdr** waits.
- The key reads everything you read in Steery. It sits in a file only your user can read.

## Done when

**Connect**: the sessions show in their groups, and requests waiting on you show under **Asks you**. A session dispatched to this computer reads **Open in Steery** while it works. Once its run stops, **Open in Herdr** opens a tab where pi resumes it with the whole conversation, and the row then shows the terminal icon and **Show in Herdr**.
