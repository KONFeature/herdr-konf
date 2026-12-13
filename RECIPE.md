# herdr-konf

My Herdr window: Herdr Power Tools' workspace with pinned spaces in the Spaces sidebar, and the Pi sub-agent runs of each agent in the Agents list.

![The sidebar: pinned spaces, and an agent with its sub-agent runs](preview.png)

## What you see

The `herdr-powertools` layout of [Herdr Power Tools](https://github.com/stefanoginella/herdr-powertools/blob/main/RECIPE.md) trimmed down, with a 397 px sidebar and Herdr's own status bar and notifications. From top to bottom on the left: Herdr's 46 px `workspace-chrome` brand block, the Spaces sidebar and the Agents list sharing the height, and the 69 px footer. On the right: the 42 px tab bar, the panes as cards (8 px gap, 30 px header, the panes you're not in faded by 0.3), the Files / Git / Search / Atelier / LibreChat / Steery panel (hidden until opened), and a 28 px status row with Herdr's `workspace-status`, Back and Forward, and Quick Actions.

## How it behaves

As Power Tools' layout, plus what this repository's mods add: see [Spaces Sidebar (pinned spaces)](packages/spaces-sidebar/RECIPE.md), [Mark Agents Unread (with sub-agent runs)](packages/mark-agents-unread/RECIPE.md), [Tabs Names (with Atelier, LibreChat and Steery buttons)](packages/tabs-names/RECIPE.md), [Atelier](packages/atelier/RECIPE.md) (the panel's Atelier tab: the tab bar's **Atelier**, or `Cmd+Shift+A`), [LibreChat](packages/librechat/RECIPE.md) (the panel's LibreChat tab: the tab bar's **LibreChat**, or `Cmd+Shift+C`) and [Steery](packages/steery/RECIPE.md) (the panel's Steery tab: the tab bar's **Steery**, or `Cmd+Shift+S`). With the Pi extension installed, a Pi agent asking a question with pi-ask-user, or waiting on a focused pi-interactive-shell overlay you drive, is shown as Needs you, with Herdr's blocked sound and notification.

## Built from

`layouts/herdr-konf.json`, a trimmed copy of Power Tools' `herdr-powertools.json`. Blocks: `spaces` → `spaces-sidebar`, `agents` → `mark-agents-unread`, `tabs` → `tabs-names`, `atelier` → `atelier` and `librechat` → `librechat` (this repository); the pane header `pane-names`, `files` → `file-explorer`, `changes` → `git-panel`, `search` and `search-keys` → `project-search`, `back-forward` → `back-and-forward`, `quick-actions-status` → `quick-actions` (Power Tools); `brand` and `sidebar-footer` → `workspace-chrome` and `status` → `workspace-status` (Herdr). The root has `link_handlers: ["editor-links"]`. `keys.json` is my whole key file.

## Watch out

Install the Power Tools mods named above first, or their blocks stay empty. The root `keys.json` binds every key I use: herdr-pkg skips the ones you already use.

## Done when

`layout.switch {name: "herdr-konf"}` shows the sidebar with Spaces and Agents, the tab bar's Files, Git, Search, Atelier and LibreChat open their panel, and a pinned closed space shows dimmed in the Spaces sidebar.
