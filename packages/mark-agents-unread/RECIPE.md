# Mark Agents Unread (with sub-agent runs)

Herdr Power Tools' Agents list, which also shows the runs an agent reports as sub-records, such as pi-subagents' background and foreground children: what each one is doing, which finished, which failed and which waits on you, nested under the agent that started it.

![An agent with a workflow of sub-agent runs nested under it](preview.png)

## What you see

Everything [Power Tools' Mark Agents Unread](https://github.com/stefanoginella/herdr-powertools/blob/main/packages/mark-agents-unread/RECIPE.md) shows: the Agents sidebar in priority groups or by space, a clickable ring on idle rows to mark one unread, pins, and sub-agents (`hc run` children) under their parent.

Under an agent, each sub-record of its terminal is a 26 px row with the same tree lines as a sub-agent: a 14 px terminal glyph in the dim color, the record's title (for pi-subagents the agent or workflow step, like `scout` or `review`), then ` · ` and its message in the dim color (`Running grep`, `Finished`). On the right, its status as for agents: a spinner while working, **Needs you** (or `!` in the priority view) when blocked, a dot when done, a ring when idle, and a red `×` when it failed. A workflow's steps are nested one level under the workflow's own row.

## How it behaves

- A blocked record moves its agent to **Needs you**. A working one counts as working. A finished or failed run never pulls its agent up.
- Working and blocked rows stay. A finished row goes 5 minutes after the list first saw it finished, a failed one after 15.
- Click a row: the terminal it belongs to gets the focus, or opens in a peek when it has no pane.
- Hover a row for its full title and message.
- The chevron on the agent's row folds its sub-agents and records together; folded, it shows how many, in the most urgent color.

## Built from

Install `mods/mark-agents-unread/` in place of Power Tools' mod of the same name; a layout's `agents` block with `content.mod` `mark-agents-unread` needs no change.

- Records come from `terminals()`: each terminal has `records`, `{ id: { state, app, title, msg, kind, progress } }`, the program's OSC 7501 records other than its main one (`hc get <t> --json` shows the same).
- pi-subagents writes `subagents/<run>` for a background run and `subagents/<run>.<key>` for a workflow step. This repository's Pi extension writes `subagents-fg/<run>.<index>` for a foreground child. The list shows any program's records: an id `<a>.<b>` nests under record `<a>` when the same terminal has it.
- When each record was first seen finished is kept in the mod's `localStorage` (`records-finished`), so the 5 and 15 minutes survive a restart.
- `records.js` holds the pure logic (visibility, nesting, rank) with `records.test.mjs`.

## Watch out

- Herdr itself knows nothing of records: its sounds, notifications and the space's status follow the agent's own status only. Only this list (and the Spaces sidebar fork's badge) read them.
- A program that clears its records (pi-subagents does after a session switch or reload) makes the rows go at once.
- `terminals()` copies the whole list: read it once a render.

## Done when

Start a background pi-subagents workflow from a Pi agent: its rows appear under the agent with spinners, steps nested under the workflow, and turn to dots as they finish, then go 5 minutes later. A run asking a question the parent leaves unanswered moves the agent to Needs you. A foreground `subagent` call shows its child while it runs (with the Pi extension installed).
