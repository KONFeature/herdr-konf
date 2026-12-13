# Steery

[Steery](https://steery.dev)'s control panel in a Herdr side panel: the requests that wait on you, and your workspace's sessions. A session on this computer opens in Herdr in one click, including the headless `pi` sessions that Steery dispatched. Any session can be followed live in a Herdr tab. Words for Steery, or for one session, go from the panel.

## What you see

A panel, **Steery**. A 40px header: a ship's wheel, *Steery*, the workspace's name when your key reaches several (click it for the next one), the grouping button, reload (a spinner while it loads) and **Open Steery** (the dashboard in the browser). Under it:

- **Asks you**: the open requests your Steery Inbox shows. Each row has the request, the session and machine it came from, and its age. Click one to answer it in Steery.
- The sessions, by what they do now: **Needs you** (waiting on a person, or failed), **Working**, **Waiting**, **Quiet**. Or, with the grouping button, by workstream, the busiest first. Then **Snoozed** and **Parked**, folded (click the title). Each row has a dot in its standing's color, the session's title, its chapter (and its machine when it is another one, and its snooze), its age, and a terminal icon when a Herdr tab runs it.
- A box for words, then a footer: today's agent time and fresh tokens (hover for waiting time and requests), and **Disconnect**.

Click a row for its newest line, the web links it points at, and its buttons. Double-click does the first button.

| The session | First button | What it does |
|---|---|---|
| A Herdr tab runs it | **Show in Herdr** | Shows that tab. |
| Nothing runs it, on this computer | **Open in Herdr** | Runs the command Steery gives (`cd <folder> && pi --session <id>`) in a new tab: in the space of that folder, else a new space. |
| Steery's own run works in it (a dispatched `pi --mode rpc`) | **Watch** | Its Watch tab. **Open in Herdr** waits until the run stops. |
| Another machine has it | **Copy command** | Copies the command to run there. |
| A terminal outside Herdr runs it | (none) | **Open in Herdr** is off, with the reason. |

Every row also has **Watch**, **Open in Steery** and **Snooze** (1 hour, tomorrow 9:00, or until its waits end; **Unsnooze** on a snoozed one).

**Watch** opens a tab whose only pane is the session's conversation: what you typed, what its agent wrote and thought, its timeline lines, newest at the bottom and live while it works. Its header has the session's standing, machine, model, context left and chapter, with the same buttons, and a box for words to it.

**The box** sends words to the session you clicked open, or, with none, to Steery: Steery's judge picks a session (or a new one), the box says where, and you **Send** or **Withdraw**.

## Steery while the panel is hidden

The copy in the layout keeps working while hidden:

- A new request posts a Herdr notification (click it to answer in Steery). The tab bar's **Steery** button shows how many wait on you.
- A pi tab whose Steery session waits on you shows as **Needs you** in Herdr, with its sound, through this repository's Pi extension (`extensions/herdr-bridge.ts`).

## Connecting

The panel asks once. **Connect** runs `steery keys put --name "Herdr panel"` on this computer. Steery's command line runs as this machine, so the key is a child of this machine's key: it reads what you read, and its parent tells the panel which sessions are on this computer. The key stays in `<app home>/data/steery/key.json`, mode 600 in a 700 folder.

Sending words and snoozing are yours alone in Steery, so they go with your own sign-in. When you have none on this computer, the panel runs `steery login`, opens its page in the browser, and waits for you to approve it. A sign-in lasts 10 minutes.

**Disconnect** (bottom of the panel) forgets the key and opens a tab with `steery keys delete --id <key>`. Only a person revokes a key, so that command shows a sign-in link first.

## Built from

Install `mods/steery/` and put a block for it in your layout. This repository's `herdr-konf` layout has it as the `steery` child of the right panel's stack, beside Files, Git, Search, Atelier and LibreChat:

```json
{ "id": "steery", "type": "block", "content": { "mod": "steery" } }
```

`keys.json` binds `cmd-shift-s` to `mod.open:steery` (palette: **Steery Sessions**). It shows the panel, and hides it when it shows. On a layout without a Steery block it opens the panel as a dialog, which shows and polls only while open: no notifications, count or Needs you then. With this repository's [`tabs-names`](../tabs-names/RECIPE.md), the tab bar has a **Steery** button with the count.

- The data comes from Steery's HTTP API with the panel's key: `GET /v1/workspaces`, `/v1/sessions` (Steery's default list: unparked, and parked in the last three days), `/v1/cards?status=open`, `/v1/tags`, `/v1/usage`, `/v1/sessions/get` (a Watch tab).
- What changes comes from Steery's event stream (`GET /v1/events`), which a background `curl` writes to `<app home>/data/steery/events/`. Rows Steery names as changed are read again at once while the panel shows, within 10 seconds while hidden. Without the stream, the panel reads everything every 5 seconds while shown, 30 while hidden.
- Sending words is `POST /v1/sessions/steer` or `PUT /v1/throws` (then `/submit`, or `DELETE` to withdraw); snoozing is `POST /v1/sessions/<id>/snooze`. Both use the sign-in that `steery login` keeps in `~/.config/steery/bearer.json`.
- How a session opens is Steery's `open`, as the machine that holds the session reported it: a command, the pid of the process that holds it, or a link. The panel runs the command as written (`sh -c`).
- The panel adds its block's id to the shared `workspace.panels` list, so the tab bar brings it back with its space.
- `model.js` holds the pure rules, with `model.test.mjs`.

## Watch out

- It needs Steery's command line, set up on this computer (`steery setup`), and `curl`.
- pi asks to trust a folder it has not seen. Steery's worktrees (`~/.pi/wt/…`) are new folders, so a dispatched session often opens on that question.
- A tab opened while Steery's own run works in the session would load the session once and miss the run's next steps. That is why **Open in Herdr** waits, and **Watch** is there.
- While you are signed in (10 minutes), the `steery` command on this computer acts as you, for every program that runs it.
- Session links are the web links a session put in its pointers. Steery's full list of a session's links is yours alone and is not read.
- The key reads everything you read in Steery. It sits in a file only your user can read.

## Done when

**Connect**: the sessions show in their groups, and requests waiting on you show under **Asks you**, counted on the tab bar. A new request while the panel is hidden posts a notification. A session dispatched to this computer reads **Watch** while it works, and its Watch tab follows the run. Once its run stops, **Open in Herdr** opens a tab where pi resumes it with the whole conversation, and the row then shows the terminal icon and **Show in Herdr**. Words sent from the box show in the session in Steery.
