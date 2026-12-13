# herdr-konf

My [Herdr](https://herdr.dev) app setup, built on [Herdr Power Tools](https://github.com/stefanoginella/herdr-powertools), with a few additions for running [Pi](https://pi.dev) agents in it:

- **Pinned spaces.** A pinned space keeps its row in the sidebar after it closes. Click the row to open it again in the same folder, under the same name and color.
- **Sub-agents in the Agents list.** Runs started with [pi-subagents](https://github.com/nicobailon/pi-subagents) show under the agent that started them: what each one is doing, which finished, which failed and which is waiting on you.
- **Atelier sandboxes as machines.** A panel lists the sandboxes of your [Atelier](https://github.com/KONFeature/atelier) servers. Spawn one from a repo, open it as a Herdr machine (its spaces, terminals and agents' status, like any ssh machine), pause, resume or destroy it.
- **LibreChat agents in a side panel.** Chat with the agents of your [LibreChat](https://www.librechat.ai) servers beside your terminals: answers stream in with the tools the agent calls, conversations continue on the server, and an answer that comes while you look elsewhere gets a notification.
- **Steery's control panel in a side panel.** See what your [Steery](https://steery.dev) sessions do and what waits on you, with a notification and a count on the tab bar when Steery asks you something. A session on this computer opens in a Herdr tab in one click, the headless `pi` runs Steery dispatched included; any session can be followed live in a tab of its own. Send words to Steery or to one session, and snooze sessions, from the panel.
- **Questions count as blocked.** When Pi asks you something with [pi-ask-user](https://github.com/edlsh/pi-ask-user), Herdr marks the agent **Needs you**, plays its sound and posts its notification, the same as for a permission prompt. So does a [pi-interactive-shell](https://github.com/nicobailon/pi-interactive-shell) overlay that has the focus and waits for you to type, and a pi whose Steery session waits on you.

![The sidebar: pinned spaces, and an agent with its sub-agent runs](preview.png)

## What's here

| Part | What it does | Install as |
|---|---|---|
| [`packages/spaces-sidebar`](packages/spaces-sidebar/RECIPE.md) | Power Tools' Spaces sidebar, plus pinned spaces, a switch for the container buttons, and space badges that turn red when a sub-agent needs you | herdr mod `spaces-sidebar` |
| [`packages/mark-agents-unread`](packages/mark-agents-unread/RECIPE.md) | Power Tools' Agents list, plus a row for every sub-record an agent reports: pi-subagents runs, nested under their workflow | herdr mod `mark-agents-unread` |
| [`packages/tabs-names`](packages/tabs-names/RECIPE.md) | Power Tools' tab bar (from `hide-names`), plus **Atelier**, **LibreChat** and **Steery** buttons beside Files, Search and Git | herdr mod `tabs-names` |
| [`packages/atelier`](packages/atelier/RECIPE.md) | Atelier sandboxes in a side panel: list, spawn, open as Herdr machines, pause, destroy | herdr mod `atelier` |
| [`packages/librechat`](packages/librechat/RECIPE.md) | LibreChat agents in a side panel: pick an agent, chat, see its tool calls, stop, come back to recent chats | herdr mod `librechat` |
| [`packages/steery`](packages/steery/RECIPE.md) | Steery's control panel in a side panel: requests waiting on you (notified), sessions by what they do or by workstream, open or follow a session in Herdr, send words, snooze | herdr mod `steery` |
| [`extensions/herdr-bridge.ts`](docs/agents/herdr-bridge.md) | Pi extension: reports pi-ask-user prompts, focused interactive shells and Steery sessions waiting on you as `blocked`, and foreground pi-subagents children as sub-records | Pi package (this repository) |
| [`layouts/herdr-konf.json`](RECIPE.md) | My layout: a trimmed Power Tools layout with the mods above | herdr layout `herdr-konf` |
| `keys.json`, `settings.json` | My key bindings and settings | copy what you want |

The three forks are **drop-in**: they keep Power Tools' mod names, so a layout that uses Power Tools' `spaces-sidebar`, `mark-agents-unread` and `tabs-names` picks them up unchanged. They follow Power Tools' changes through [`scripts/upstream.py`](#keeping-up-with-power-tools).

## How Pi and Herdr talk

Herdr learns what an agent is doing from the [OSC 7501 program status](https://www.superlogical.com/rex/docs/build/program-status) the program writes to its terminal. Pi reports its own state on the terminal's main record (`working`, `blocked`, `done`, `idle`, `error`). A program can also report other records by id, and herdr-core keeps them on the terminal (`hc get <t> --json` → `records`):

- pi-subagents reports each **background** run as `subagents/<run>`, and each workflow child as `subagents/<run>.<key>`.
- The bridge in `extensions/` reports each **foreground** child as `subagents-fg/<run>.<index>`.

Herdr's own Agents list only shows terminals. The `mark-agents-unread` fork draws these records under their agent, and a `blocked` record (a child's question the parent left unanswered) moves the agent to **Needs you**.

pi-ask-user announces its prompts on Pi's event bus (`herdr:blocked`) but nothing turned that into a terminal status. The bridge does, through Pi's own blocked reporting, so Herdr treats a question like a permission prompt. It does the same while a pi-interactive-shell overlay you drive has the focus: that tool returns as soon as the overlay opens, so Pi's turn ends and Herdr would otherwise show it as done. And while the Steery panel lists the pi's Steery session as waiting on you: Steery's own pi extension reports only to Steery.

## Install

### The Pi extension

```sh
pi install git:github.com/KONFeature/herdr-konf
```

Then `/reload` (or restart) running Pi sessions. It needs Pi 1.7 or newer, and does something only in Pi's interactive mode inside a terminal that supports OSC 7501, such as Herdr's.

### The mods, with herdr-pkg

Install [herdr-pkg](https://github.com/manastalukdar/herdr-pkg#install) first. If Power Tools' versions of the forked mods are installed, remove them (herdr-pkg keeps a copy in `data/pkg/removed/`; `--force` because your layout uses them, until the fork takes their place), then install these:

```sh
pkg="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/pkg/pkg.py"
for m in spaces-sidebar mark-agents-unread tabs-names; do python3 "$pkg" remove "$m" --force; done
python3 "$pkg" install KONFeature/herdr-konf/packages/spaces-sidebar --yes
python3 "$pkg" install KONFeature/herdr-konf/packages/mark-agents-unread --yes
python3 "$pkg" install KONFeature/herdr-konf/packages/tabs-names --yes
```

Removing a mod unbinds the keys herdr-pkg installed with it, and installing the fork binds its own back. herdr-pkg may have recorded the whole `hide-names` package's keys with `tabs-names`: if `Cmd+Shift+H` (Hide Names) stops working, bind it again in `keys.json`.

Your shared state stays: folders, unread marks and pinned spaces live in Herdr's shared state, not in the mod folders.

The Atelier panel is a mod of its own. Install it, then give it a block in your layout (see [its recipe](packages/atelier/RECIPE.md#built-from); the `herdr-konf` layout has one):

```sh
python3 "$pkg" install KONFeature/herdr-konf/packages/atelier --yes
```

The LibreChat panel likewise (see [its recipe](packages/librechat/RECIPE.md#built-from)). It needs `curl`:

```sh
python3 "$pkg" install KONFeature/herdr-konf/packages/librechat --yes
```

The Steery panel likewise (see [its recipe](packages/steery/RECIPE.md#built-from)). It needs Steery's command line, set up on this computer (`steery setup`):

```sh
python3 "$pkg" install KONFeature/herdr-konf/packages/steery --yes
```

To use my whole layout, install the rest of [Power Tools](https://github.com/stefanoginella/herdr-powertools#install) (`file-explorer`, `file-editor`, `git-panel`, `git-diff`, `project-search`, `go-to-file`, `back-and-forward`, `quick-actions`, `powertools-settings` and the `pane-names` clone from `hide-names`), then the root package:

```sh
python3 "$pkg" install KONFeature/herdr-konf --yes
herdr-app do layout.switch '{"name":"herdr-konf"}'
```

## Using it

**Pin a space:** right-click it → **Pin**, or run **Pin / Unpin Space** from the palette (Cmd+Shift+P) for the shown space. Close it and its row stays, dimmed, with a pin. Click the row (or right-click → **Reopen**) to open it again. Right-click → **Unpin** to let it go.

**Container buttons:** the palette's **Show / Hide Container Buttons** turns the DDEV / Docker Compose buttons on space rows, and their polling, on and off.

**Atelier:** the tab bar's **Atelier** button or `Cmd+Shift+A` shows the panel (palette: **Atelier Sandboxes**). Its **+** adds a server: paste its address, **Sign in**, **Allow** in the browser. It names the server and finds its ssh Host, and sets ssh up when it isn't (or takes an API key, for servers before Atelier 3.2). Click a sandbox for **Open**, **Pause**, **Detach**, **Copy ssh**, **Console** and **Destroy**, or double-click it to open it. **Spawn** on a server picks a repo and a branch.

**LibreChat:** the tab bar's **LibreChat** button or `Cmd+Shift+C` shows the panel (palette: **LibreChat Agents**). Its **+** adds a server: its address and an Agent API key (in LibreChat: Settings › Data & Privacy › Agent API Keys). Click an agent to chat with it. Enter sends, Shift+Enter adds a line, **Stop** ends a turn. Tool calls show as cards you can open. Recent chats stay listed. LibreChat keeps the conversation (and its history in your account) when the server stores responses.

**Steery:** the tab bar's **Steery** button or `Cmd+Shift+S` shows the panel (palette: **Steery Sessions**). **Connect** once: it makes a Steery key for the panel with the `steery` command. Requests that wait on you show under **Asks you** (click one to answer it in Steery); a new one posts a notification while the panel is hidden, and the tab bar's button counts them. Click a session for **Open in Herdr** (a new tab resumes it), **Show in Herdr** (the tab that runs it), **Watch** (its conversation, live, in a tab), **Open in Steery** and **Snooze**. While Steery's own run works in a session, **Watch** comes first and **Open in Herdr** waits for that run to stop. The box at the bottom sends words to the session you clicked, or to Steery, which picks a session and asks you to confirm. Sending and snoozing act as you: the first one in 10 minutes opens Steery's sign-in page in your browser. The header's folder button groups sessions by workstream; the footer shows today's agent time and tokens.

**Sub-agents:** they show by themselves. Running and waiting runs stay listed. A finished run stays 5 minutes, a failed one 15, then it goes. Click a row to go to the terminal it belongs to. The chevron on the agent's row folds them.

## Keeping up with Power Tools

`upstream.json` records the Power Tools commit the forks were last merged with.

```sh
python3 scripts/upstream.py check            # which upstream commits touched the forked mods
python3 scripts/upstream.py merge            # merge them, file by file (git merge-file)
```

A file with conflicts gets `<<<<<<< konf` markers. Resolve them, then `python3 scripts/upstream.py merge --record`. Run `npm test` and `herdr-app check` on the forked mods before committing.

## Development

```sh
python3 scripts/sync-mods.py --watch     # copy packages/*/mods/* into ~/.config/herdr-app/mods as you edit
python3 scripts/sync-mods.py --layouts   # also copy layouts/herdr-konf.json
npm test                                 # node --test: the extension's and the mods' pure logic
herdr-app check ~/.config/herdr-app/mods/mark-agents-unread
herdr-app check ~/.config/herdr-app/mods/atelier
herdr-app check ~/.config/herdr-app/mods/librechat
herdr-app check ~/.config/herdr-app/mods/steery
```

For Pi, install from the checkout instead of GitHub so `/reload` picks up your edits: `pi install /path/to/herdr-konf`.

Notes for coding agents are in [AGENTS.md](AGENTS.md) and `docs/agents/`.

## Not included: pi-blackhole

[pi-blackhole](https://github.com/k0valik/pi-blackhole) only reports to Pi's footer, and a compaction already shows in Herdr as Pi's own `working · Compacting context`. Its memory workers have no event to listen to, and their state reads better in Pi's footer than in a sidebar row.

## License

Apache-2.0, like Herdr Power Tools and Herdr, whose files the forks are derived from. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
