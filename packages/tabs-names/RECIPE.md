# Tabs Names (with an Atelier button)

Herdr Power Tools' tab bar, with one more button among Files, Search and Git: **Atelier**, which opens the right panel on its Atelier tab.

## What you see

Everything [Power Tools' tab bar](https://github.com/stefanoginella/herdr-powertools/blob/main/packages/hide-names/RECIPE.md) shows: the space's tabs with their program icon and status, `+`, Editor, and Files, Search and Git when the layout has those panels. After Git, when the layout's side panel has an Atelier block, an **Atelier** button with a box glyph, drawn like the others: highlighted while the panel shows the Atelier tab.

## How it behaves

- Click **Atelier**: the side panel opens on the Atelier tab, or closes when it already shows it, as Files and Git do.
- The tab bar remembers each space's side panel. The Atelier tab is remembered too once it is listed in shared `workspace.panels`, which the Atelier panel does by itself.
- `Cmd+Shift+E` (Editor) and `Ctrl+Cmd+G` (Git) are bound as in Power Tools.

## Built from

Install `mods/tabs-names/` in place of Power Tools' mod of the same name; a layout's tab bar block with `content.mod` `tabs-names` needs no change. The button shows when the stack `panel-body` has a child with id `atelier` whose `content.mod` is `atelier` (see [Atelier](../atelier/RECIPE.md#built-from)). Its click runs `layout.select {stack: "panel-body", child: "atelier"}` and `layout.show {id: "panel"}`, or `layout.hide {id: "panel"}` when the panel already shows it.

## Watch out

- The other `hide-names` mods (`pane-names`, `hide-names`, `toast-names`) stay Power Tools' own.
- Without the Atelier mod's block in the layout, this mod is Power Tools' tab bar unchanged.

## Done when

In a layout with an Atelier block, the tab bar shows **Atelier** after Git. Clicking it opens the side panel on the Atelier tab with the button highlighted; clicking again closes it.
