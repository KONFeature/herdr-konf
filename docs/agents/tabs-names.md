# `tabs-names` (our fork)

A fork of the `tabs-names` mod of herdr-powertools (from its `hide-names` package; itself a clone of Herdr's `tabs` mod). Upstream's behavior and notes still hold. This file covers only what this fork adds. Our edits in `main.js` carry a `// konf:` comment so upstream merges stay easy.

## The Atelier button

- `render()`: `atelier` is true when `panel-body` has a child `atelier` whose `content.mod` is `atelier`. Then a `panelButton("atelier", "Atelier", "mods/tabs-names/atelier.svg")` follows Git. That's the whole change: two lines in `main.js`, plus `atelier.svg` (Lucide `box`, ISC, credited in `NOTICE`).
- The click goes through upstream's `togglePanel(id)`: hide when the panel shows that child, else `layout.select` + `layout.show`. Nothing Atelier-specific there.
- Like Search, the button follows the block, not `workspace.panels`. `syncPanel()` restores a space's panel child only if it is in `workspace.panels`; the Atelier panel adds `atelier` there on init (`listPanel()` in `packages/atelier/mods/atelier/panel.js`).
- Hide names: the label is a fixed word.

## The LibreChat button

The same, for the `librechat` mod: `librechat` is true when `panel-body` has a child `librechat` whose `content.mod` is `librechat`, and `panelButton("librechat", "LibreChat", "mods/tabs-names/librechat.svg")` follows Atelier. Two lines in `main.js`, plus `librechat.svg` (Lucide `message-square`, ISC, credited in `NOTICE`). The LibreChat panel adds `librechat` to `workspace.panels` on init (`listPanel()` in `packages/librechat/mods/librechat/panel.js`).

## The Steery button

The same, for the `steery` mod: `steery` is true when `panel-body` has a child `steery` whose `content.mod` is `steery`, and `panelButton("steery", steeryLabel, "mods/tabs-names/steery.svg")` follows LibreChat. `steeryLabel` is *Steery* with a count in the `blocked` color when shared `steery.asks` (the requests waiting on the person, which the Steery panel writes) is above 0. Five lines in `main.js`, plus `steery.svg` (Lucide `ship-wheel`, ISC, credited in `NOTICE`). The Steery panel adds `steery` to `workspace.panels` on init (`listPanel()` in `packages/steery/mods/steery/panel.js`).

## Behavior to preserve

- Each button shows only with its block, so the fork is Power Tools' tab bar for anyone without them.
- `Cmd+Shift+A` (the Atelier mod's own toggle), `Cmd+Shift+C` (LibreChat's) and `Cmd+Shift+S` (Steery's) do what their buttons do; keep them in step if one changes.

## Tried and not tried

- Tried live (`herdr-app shot`): the button after Git, and highlighted with the panel open on the Atelier tab, after running the two commands its click runs. The LibreChat button after Atelier, highlighted with the LibreChat panel shown by `mod.open librechat`. The Steery button after LibreChat, highlighted with the Steery panel shown by `mod.open steery`.
- Not tried by hand (pointer): the click itself, and its hover.
