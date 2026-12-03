# Tabs Names (with Atelier and LibreChat buttons)

Herdr Power Tools' tab bar, with two more buttons among Files, Search and Git: **Atelier** and **LibreChat**, which open the right panel on their tab.

## What you see

Everything [Power Tools' tab bar](https://github.com/stefanoginella/herdr-powertools/blob/main/packages/hide-names/RECIPE.md) shows: the space's tabs with their program icon and status, `+`, Editor, and Files, Search and Git when the layout has those panels. After Git, when the layout's side panel has an Atelier block, an **Atelier** button with a box glyph. After it, when the panel has a LibreChat block, a **LibreChat** button with a speech bubble. Both are drawn like the others, and highlighted while the panel shows their tab.

## How it behaves

- Click **Atelier** or **LibreChat**: the side panel opens on that tab, or closes when it already shows it, as Files and Git do.
- The tab bar remembers each space's side panel. The Atelier and LibreChat tabs are remembered too once they are listed in shared `workspace.panels`, which their panels do by themselves.
- `Cmd+Shift+E` (Editor) and `Ctrl+Cmd+G` (Git) are bound as in Power Tools.

## Built from

Install `mods/tabs-names/` in place of Power Tools' mod of the same name. A layout's tab bar block with `content.mod` `tabs-names` needs no change. The Atelier button shows when the stack `panel-body` has a child with id `atelier` whose `content.mod` is `atelier` (see [Atelier](../atelier/RECIPE.md#built-from)). The LibreChat button does the same for id and mod `librechat` (see [LibreChat](../librechat/RECIPE.md#built-from)). A click runs `layout.select {stack: "panel-body", child: <id>}` and `layout.show {id: "panel"}`, or `layout.hide {id: "panel"}` when the panel already shows it.

## Watch out

- The other `hide-names` mods (`pane-names`, `hide-names`, `toast-names`) stay Power Tools' own.
- Without the Atelier and LibreChat blocks in the layout, this mod is Power Tools' tab bar unchanged.

## Done when

In a layout with an Atelier block and a LibreChat block, the tab bar shows **Atelier** then **LibreChat** after Git. Clicking one opens the side panel on its tab with the button highlighted. Clicking it again closes the panel.
