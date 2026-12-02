# Spaces Sidebar (pinned spaces)

Herdr Power Tools' Spaces sidebar, with pinned spaces: a space you pin keeps its row after you close it, and one click opens it again where it was. A space's badge also turns to Needs you when one of its agents' sub-agents is waiting on you.

![Folders of spaces, two of them pinned and closed](preview.png)

## What you see

Everything [Power Tools' Spaces Sidebar](https://github.com/stefanoginella/herdr-powertools/blob/main/packages/spaces-sidebar/RECIPE.md) shows: a section per machine, foldable folders, worktrees under their repository, a badge on each avatar counting its agents in the color of the most urgent one, and DDEV / Compose buttons at the end of a row.

A pinned space that is closed keeps its row, in its folder and place, dimmed: the avatar at 40% opacity in its color, the name in the dim text color, and a 12 px pin icon at the end of the row. While it reopens, the pin turns into a spinner.

## How it behaves

- **Pin:** right-click a space → **Pin** (hint "stays when closed"), or the palette's **Pin / Unpin Space** for the shown space. **Unpin** is in the same places.
- **Close a pinned space:** its row stays, dimmed.
- **Reopen:** click the dimmed row, or right-click → **Reopen**. A new space opens in the folder the space's first terminal was last in, with the space's name if it had been given one and its avatar color. The new space takes the dimmed row's place in the folders. If it can't be opened, a notification says why.
- **Unpin a closed space:** right-click → **Unpin**. The row goes.
- **Container buttons:** the palette's **Show / Hide Container Buttons** turns the DDEV / Docker Compose buttons and their polling on or off for the whole sidebar.
- **Badge:** an agent counts as blocked when its own status is blocked, or when one of its terminal's OSC 7501 sub-records is (for example a pi-subagents run whose question the parent agent left unanswered).

## Built from

Install `mods/spaces-sidebar/` in place of Power Tools' mod of the same name; a layout's `spaces` block with `content.mod` `spaces-sidebar` needs no change.

- Pins are kept in shared `space.pins`: `{ spaceId: { name, named, folder, machine, color } }`. The sidebar rewrites each open pinned space's record as it changes (name, its first terminal's live folder or its repository root, `space.colors`). A closed pinned space stays in shared `space.folders`: pruning skips it.
- Reopening runs `herdr-app do space.new --folder <folder> --machine <machine> [--name <name>]` through `exec`, reads the new space id from its output, replaces the old id in `space.folders`, moves the pin record to the new id and copies the color in `space.colors`.
- The row menu asks for a reopen through shared `spaces-sidebar.reopen` (`{ id, at }`), which the sidebar takes while drawing: the popup closes before work it started could finish.
- Container buttons follow shared `spaces-sidebar.containers` (absent or true: on).
- The badge reads `terminals()` once a render for terminals with a `blocked` record.
- Commands `spaces-sidebar.toggle-pin` and `spaces-sidebar.toggle-containers`, with palette entries in `mod.json`.

## Watch out

- The reopened space is a new space with a new id: only a shell in the folder, not the tabs or agents it had.
- A pinned space with no known folder yet (pinned and closed before any terminal reported one) has no row to show.
- The mod runs `herdr-app` to reopen a space, so `herdr-app` must be on the app's `PATH` (Herdr creates `~/.local/bin/herdr-app` on macOS).
- Two copies of the sidebar in one layout would both take a toggle command.

## Done when

Pin a space, close it: its row stays dimmed with a pin. Click it: a space opens in the same folder, under the same name and color, in the same place in its folder. Unpin a closed one: its row goes. Hide the container buttons from the palette and no Docker or DDEV command runs any more. A sub-agent's blocked record turns its space's badge to the blocked color.
