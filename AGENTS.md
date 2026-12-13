# herdr-konf

My [Herdr](https://herdr.dev) app setup, published: three mods forked from
[herdr-powertools](https://github.com/stefanoginella/herdr-powertools), the layout and keys I use, and a
Pi extension that tells Herdr more about what Pi is doing. Read `README.md` for what each part does.

Herdr's own manual is `AGENTS.md` in the app home (`~/.config/herdr-app/AGENTS.md`, rewritten by
Herdr on every start). Read the parts you need before changing a mod: `## Mods`, `### UI`,
`### The herdr module`, plus `herdr.d.ts` and `gpui-kit.d.ts` next to it.

## Layout of the repository

| Path | What it is | Notes |
|---|---|---|
| `packages/spaces-sidebar/` | herdr-pkg package: fork of powertools' `spaces-sidebar` + pinned spaces, container toggle, badges that follow sub-agent records | `docs/agents/spaces-sidebar.md` |
| `packages/tabs-names/` | herdr-pkg package: fork of powertools' `tabs-names` (from `hide-names`) + Atelier, LibreChat and Steery buttons among the panel buttons | `docs/agents/tabs-names.md` |
| `packages/mark-agents-unread/` | herdr-pkg package: fork of powertools' `mark-agents-unread` + OSC 7501 sub-record rows (pi-subagents runs) | `docs/agents/mark-agents-unread.md` |
| `packages/atelier/` | herdr-pkg package: our own mod, Atelier sandboxes as Herdr machines (list, spawn, open, pause, destroy) | `docs/agents/atelier.md` |
| `packages/librechat/` | herdr-pkg package: our own mod, chat with LibreChat agents in a side panel (Agents API, streamed through a background curl) | `docs/agents/librechat.md` |
| `packages/steery/` | herdr-pkg package: our own mod, Steery's control panel (sessions, requests) and Open in Herdr for the sessions on this computer (Steery's HTTP API, a key from `steery keys put`) | `docs/agents/steery.md` |
| `extensions/` | Pi extension `herdr-bridge.ts`: pi-ask-user prompts and focused pi-interactive-shell overlays as `blocked`, foreground pi-subagents children as OSC 7501 records | `docs/agents/herdr-bridge.md` |
| `layouts/herdr-konf.json` | My layout: a trimmed copy of powertools' layout using the forks | |
| `keys.json`, `settings.json` | My keys and settings, as in my app home | |
| `upstream.json` | The powertools commit the forks were last merged with, and where each fork lives | |
| `scripts/sync-mods.py` | Copies `packages/*/mods/*` (and with `--layouts` the layout) into the app home; `--watch`, `--check` | |
| `scripts/upstream.py` | `check` / `merge` powertools changes into the forks (3-way, per file) | |

The root folder is itself a herdr-pkg package (the layout plus `keys.json`) and a Pi package
(`package.json` → `pi.extensions`).

## Working here

- Edit mods under `packages/`, never in the app home. `python3 scripts/sync-mods.py` (or `--watch`)
  copies them in; then `herdr-app check ~/.config/herdr-app/mods/<name>`, `herdr-app status`, and
  look with `herdr-app shot`.
- Tests: `npm test` (`node --test extensions/ packages/`). Pure logic goes in its own module with a
  `*.test.mjs` / `*.test.ts` next to it; mod files import only from their own folder.
- The forks stay close to upstream so `scripts/upstream.py merge` stays easy: keep edits small, in
  their own modules where possible, and mark the lines in upstream files with a `// konf:` comment.
  After a merge, run the tests and `herdr-app check`, and read the notes' "Behavior to preserve".
- Keep the notes true: a change to what a mod or the extension does goes into its file in
  `docs/agents/` in the same commit.
- Pointer drags, hovers and typing can't be driven from a shell. Say so when a change to those paths
  was not tried by hand.

## Git

- **This repository is public.** Before every commit read `git diff --cached`: no secrets or tokens,
  no personal information, no home or project paths (`/Users/...`), no machine, client or project
  names, in files, screenshots and commit messages. Screenshots come from a sandbox Herdr with
  made-up projects, never the owner's window.
- Never commit app state (`shared.json`, `view.json`, `data/`, `layouts/.state/`).
- Conventional Commits: `<type>(<scope>): <description>`.
