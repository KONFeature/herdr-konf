# `mark-agents-unread` (our fork)

A fork of the `mark-agents-unread` mod of herdr-powertools (itself a clone of Herdr's `agents` list). Upstream's behavior and notes (`agents-unread.md`) still hold. This file covers only what this fork adds. Our edits in `main.js` carry a `// konf:` comment so upstream merges stay easy.

## OSC 7501 records as sub-rows

A terminal's other OSC 7501 records (`terminals()[i].records`, `{ [id]: { state, app?, title?, msg?, kind?, progress? } }`, e.g. pi-subagents runs: `subagents/<run>` for background runs, `subagents-fg/<run>.<i>` for foreground ones) are drawn as sub-rows, of any app.

- Where: under each agent row, before its hc sub-agents, and under each hc sub-agent row for its own records. Same tree lines as `subRow()`. Nothing in the collapsed rail.
- A row: a neutral terminal glyph, the record's title (fallback: the last id segment), a dim `· msg`, the status on the right. Tooltip `title · msg`. Working: spinner. Blocked: `Needs you` (`!` in the priority view). Error: a red `×` with tooltip `Failed`. Done: dot. Idle: ring.
- Nesting: a record whose id is `<other id>.<suffix>` (the other on the same terminal) is drawn one level under it, as pi-subagents workflow children (`subagents/<wf>.<key>`) under `subagents/<wf>`. Visibility applies per record: a child of a hidden record attaches to the nearest visible ancestor, else to the agent (`forest()` in `records.js`).
- Click: `pane.focus {terminal}` if the terminal has a pane, else `terminal.peek`.
- Visibility: working and blocked always. Done and idle go 5 minutes after the mod first saw them finished, error after 15. The stamps (`records-finished`: `{ "<address>#<id>": ms }`) live in memory and in this mod's `localStorage`; a record that works again loses its stamp, a record that disappeared is pruned (not while `terminals()` is empty, as at start-up).
- Urgency: a blocked record ranks its agent as blocked, a working one as working; done, error and idle pull nothing. The fold chevron and its folded count include record rows (colored by the most urgent: blocked, working, else dim).
- `setAgentOrder()` stays agents only. Hide names: titles and messages are drawn as they are (role names and tool names).

## What is where

- `records.js`: the pure logic (which records show, their status, rank, the stamps). `records.test.mjs`: its tests (`node --test packages/mark-agents-unread/mods/mark-agents-unread/`).
- `main.js`: `loadRecords()` fills `this.recMap` (address → forest of visible records) each render; `tree()` puts record items (`{ r, lines }`, nested ones through `recTree()`) before sub-agents (`{ t, lines }`); `recRow()` draws one. `urgency`, `fold` and `withKids` handle both kinds.

## Tried and not tried

- Tried live with a throwaway terminal emitting blocked, error and done records beside real working ones: rows, tree lines, the parent moving to Needs you and the `!`/`×`/dot indicators render (`herdr-app shot`).
- Not tried by hand (pointer): clicking a record row (focus or peek), the tooltips, folding with records, and the 5 and 15 minute expiry in the live window (covered by the unit tests only).
