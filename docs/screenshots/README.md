# Screenshots

How the three gallery pictures are made, so they can be taken again after a change:

- `preview.png` (the whole sidebar, a bit of the terminal)
- `packages/spaces-sidebar/preview.png` (the spaces: folders, live spaces with agent badges, closed pinned rows)
- `packages/mark-agents-unread/preview.png` (the agents list: Needs you, nested sub-record rows)

Every picture is the real app in a **sandbox**, never your own window. A second Herdr runs with its own
core, home, app home and state in `/var/tmp/hk-demo` (`HC_SESSION=hkdemo`), with made-up projects and a
stand-in Pi agent. No real project, session or machine name shows in a picture.

## Taking them again

```sh
docs/screenshots/shoot.sh
```

About half a minute. It builds the sandbox from nothing (deleting the last one), starts its window
(minimized at once), makes the `konf-demo` layout, stages the scene, shoots, crops the three files, then
quits the sandbox's window and stops its core. Your own Herdr is not touched and can stay open. Then look
at the three pictures before committing them.

Needs macOS, Herdr with `herdr-app` and `hc` on the `PATH`, `python3`, `node`, `git` and `sips` (macOS has it).

## Files

| File | What it does |
|---|---|
| `lib.sh` | The sandbox's environment (own `HOME`, `HERDR_APP_HOME`, `XDG_*`, `HC_SESSION`; no `HC_TERMINAL_*`, `HC_SOCKET`, `__CFBundleIdentifier`) and the helpers. **Source it in every shell before any `herdr-app` or `hc` command.** |
| `build.sh` | The sandbox: fake home (user "robin"), this repository's mods (`scripts/sync-mods.py --home`), the stage mod, settings, seven plain git repos |
| `launch.sh` | Starts the sandbox's window with `env -i`, so nothing of yours is in its environment |
| `shoot.sh` | Everything: build, launch, layout, scene, shot, crop, quit |
| `stage/` | A mod put in the sandbox only: it sets shared state from `stage.json` |
| `agent.sh` | The stand-in Pi agents (`workflow`, `scout`, `blocked`, `done`, `idle`): print a screen, report OSC 7501 (root status and `pi-subagents` sub-records) |

## The scene

Five spaces, each running `agent.sh`: `atlas-api` (a background workflow with `review`, `tests` and `docs`
children), `nimbus-web` (a foreground `scout` child), `ledger` (a blocked `worker` record, so it is under
Needs you), `herdr-app` (finishes while nobody looks: done), `quarry` (idle). Through the stage mod:
two folders ("Open source", "Clients"), and two closed pinned spaces (`fieldnotes`, `harbor`) as `space.pins`
records for ids that no longer exist, placed in the folders, drawn dimmed with a pin icon. The layout
`konf-demo` is Herdr's own `main` with `spaces-sidebar` and `mark-agents-unread` in the `spaces` and `agents`
blocks, and the agents list given more height.

## Looking at the sandbox

```sh
. docs/screenshots/lib.sh        # in bash: herdr-app and hc now talk to the sandbox
confirm_layout konf-demo         # status must say the sandbox's layout, not your own
herdr-app shot /tmp/look-1.png
quit_sandbox                     # close its window and stop its core
```

## What trips it up

- **Never run `herdr-app` or `hc` without `lib.sh` sourced.** Without it they talk to your own window and
  core. `shoot.sh` checks `herdr-app status` (`layout`) before the first `herdr-app do`, and only quits
  the sandbox once that has passed.
- **Unix socket paths are 103 bytes at most.** Keep the sandbox short (`HK_SHOTS_DIR`, `HK_SHOTS_SESSION`
  change it).
- **In the background nothing is drawn**, and a mod takes a request left in shared state only when it
  draws. A shot makes it draw, which is what `draw` and `req` do. A request not taken within about ten
  seconds is dropped as stale.
- **The mods read nothing while Herdr is not the active app.** `build.sh` tells the sandbox's copies that
  it always is (the same `sed` as herdr-powertools' kit).
- **The window is cut to the screen.** It is asked 1500 pt wide and 960 tall; a screen of another height
  gives another window, and the crop boxes at the end of `shoot.sh` (in points) move with it. Zoom is 1.0
  so the agents list fits in a laptop screen's height.
- **`sips` ignores a crop offset with y = 0** (and centers the crop) and fails on 1: `crop` starts at 2 px.
- **A pointer over the window leaves hover marks**; the window opens at the desktop's bottom right corner and
  is minimized at once.
- **Timing:** the agent of the `herdr-app` space turns idle 6 s after it starts, and is drawn as done because nobody
  looks. The scene waits for that. Times shown ("<1m") depend on the run being quick.
- **A viewer may show an old picture** when a file is replaced under the same path: look at a copy.
- The pictures differ a little from run to run (spinner phase): look at what changed before committing.
