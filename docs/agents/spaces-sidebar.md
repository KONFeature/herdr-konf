# `spaces-sidebar` (fork)

Notes for agents on the mod in `packages/spaces-sidebar/mods/spaces-sidebar/`. It is the `spaces-sidebar` of [herdr-powertools](https://github.com/stefanoginella/herdr-powertools) at commit `a611f0b`, plus the changes below. For what the upstream mod does and the behavior it keeps (folders, placement, pruning, stacks, menus), read upstream's `docs/agents/spaces-sidebar.md`: all of it still holds here unless this file says otherwise.

Every change is marked in the code with a `// konf:` comment, and kept small so a 3-way merge of a newer upstream stays easy. `grep -rn "konf:" packages/spaces-sidebar` lists them.

## What this fork changes

1. **Pinned spaces.** Right-click a space → Pin / Unpin (or the palette entry **Pin / Unpin Space**, command `spaces-sidebar.toggle-pin`, which acts on the shown space). A pinned space that closes keeps a dimmed row with a pin icon, in its folder and place. Clicking it (or right-click → Reopen) runs `herdr-app do space.new --folder <last folder> --machine <machine>` with `--name` if the space was named, then gives the new space the row's place in the folders (`model.replace()`), its pin record (`pins.move()`) and its avatar color.
2. **Container buttons toggle.** Upstream's DDEV / Docker Compose buttons and polling run unless shared `spaces-sidebar.containers` is `false`. Palette entry **Show / Hide Container Buttons**, command `spaces-sidebar.toggle-containers`. When off there are no buttons and no `ddev` / `docker` / `find` polling (`pollStacks()` returns at once, `stacksOf()` returns `[]`). This replaces a hardcoded `const CONTAINERS = false`.
3. **Badge urgency.** The count badge on a space's avatar takes the color of its agents' most urgent status (blocked > done > working > idle). Besides the agent's own status and the unread rule (an idle agent marked unread in `mark-agents-unread` counts as done), an agent whose terminal has a `blocked` OSC 7501 sub-record (`terminals()[i].records`, matched to the agent by `address`) counts as blocked. `terminals()` copies the whole list into JS, so `grouped()` reads it once per render into `this.subBlocked` and every `row()` reads that. In the rail (`collapsed`) no row uses it, so it is not read.

## Files

- `pins.js` (new): the pin store. `all()`, `pinned()`, `pin()`, `unpin()`, `move()`, `save()` (writes only on a real change: every `setShared` re-renders every mod), and the `REOPEN` request key.
- `urgency.js` (new, pure, no `herdr` import): `blockedAddresses(terminals)` and `mostUrgent(agents, unread, blocked)`. Tests: `urgency.test.mjs`.
- `main.js`: `ghostRow()` (the closed pinned row), `reopen()`, the pin bookkeeping in `arrange()` (open pinned spaces keep their record up to date; closed ones are drawn from it as `ghost()` nodes and are excluded from the real-order sync and from pruning), `containersOn()`, `command()` (`toggle-pin`, `toggle-containers`), `grouped()` (reads `terminals()`), `row()` (`urgency.mostUrgent`).
- `menu.js`: Pin / Unpin on the space menu, and the `"pinned"` menu (Reopen, Unpin). Reopen goes through shared `spaces-sidebar.reopen`, which the sidebar takes in `render()` (the popup closes before work it started could finish).
- `model.js`: `replace(m, from, to)`.
- `mod.json`: the two palette entries added to upstream's three.

## State keys

- `space.pins` (shared): `{ spaceId: { name, named, folder, machine, color } }`. The sidebar rewrites each open pinned space's record from the live space; a record made from the menu starts as `{}`.
- `spaces-sidebar.containers` (shared): absent or `true` = upstream's behavior; `false` = no buttons, no polling. Written only by `toggle-containers`.
- `spaces-sidebar.reopen` (shared, transient): `{ id, at }`, a reopen the menu asked for; ignored after 10 s.
- Unchanged from upstream: `space.folders`, `space.colors`, `spaces-sidebar.open`, `spaces-sidebar.create`, `spaces-sidebar.stack`, `agents.unread`.

## Behavior to preserve

- A pinned space's folder entry survives its closing: `model.prune()` skips ids in `space.pins` that have a folder. Unpinning a closed space lets the next prune drop it.
- A ghost row is never part of the real space order (`space.move` sync) and is never dragged.
- A reopened space takes the closed row's place: `model.replace()` first, then `pins.move()`. The id `space.new` prints is prefixed with the machine name for a remote one, as in `newSpaceIn()`.
- `setShared` re-renders every mod: write `space.pins` (via `pins.save()`) and `spaces-sidebar.containers` only on change. `render()` and `arrange()` run often.
- Turning containers off must stop the polling, not only hide the buttons. Turning it back on resumes within the 2 s poll timer.
- Read `terminals()` once per render, never once per row.
- With no sub-records and containers on, the mod draws and behaves as upstream.
- `toggle-pin` and `toggle-containers` assume one shown copy of the sidebar receives a command. A layout with two copies listening could toggle twice.
- If upstream's `CONTAINERS` or its badge line (`urgent = …`) changes, redo the two `konf:` spots by hand rather than merging blindly.

## Tests

`node --test packages/spaces-sidebar/mods/spaces-sidebar/` (or `npm test` at the root). `compose.test.mjs`, `creation.test.mjs` and `services.test.mjs` are upstream's and import `docs/tests/mod-view.mjs`, the harness copied from herdr-powertools: keep it at that path.

## Tried by hand, and not

Tried in the live window (a sync, then `herdr-app status` showing no error, `herdr-app check` passing, `herdr-app shot`): the sidebar renders; existing pinned closed spaces draw dimmed with the pin icon inside their folders; after one `herdr-app do spaces-sidebar.toggle-containers`, no container buttons show.

Not tried by hand: pinning or unpinning from the menu or the palette, a click or Reopen on a closed pinned row after this change (that code is the owner's earlier edit, unchanged apart from comments), turning containers back on and seeing buttons return, the palette entries themselves (only the command through `herdr-app do`), and the badge turning blocked from a real blocked sub-record: only `urgency.test.mjs` covers it, with made-up `records`. Pointer drags and clicks cannot be driven from a shell.
