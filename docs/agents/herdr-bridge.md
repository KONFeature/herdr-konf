# Herdr bridge (Pi extension)

Makes the Herdr desktop app (herdr-app and the `hc` CLI of herdr-core) see four things that Pi alone does not report:

1. A `pi-ask-user` prompt as a **blocked** agent (kind `question`).
2. **Foreground** `pi-subagents` children as OSC 7501 sub-records (`subagents-fg/<run>.<index>`).
3. A focused `pi-interactive-shell` overlay that the user drives as a **blocked** agent (kind `question`).
4. A Steery session that waits on its person as a **blocked** agent (kind `question`), from the Steery panel's list.

Load it with `pi -e <repo>/extensions/herdr-bridge.ts` (Pi loads `.ts` directly), or list it in Pi's `extensions` setting.

## Files

| File | Role |
| --- | --- |
| `extensions/herdr-bridge.ts` | Default export `function (pi: ExtensionAPI)`. Event wiring, blocker overlays (`createBlocker`), record bookkeeping, timers and the shell poll. |
| `extensions/program-status.ts` | Pure helpers: sanitizing and base64 encoding, record ids, state/message mapping, record and clear sequences, extraction of children from `subagent` tool details, gating. No Pi imports. |
| `extensions/program-status.test.ts` | `node:test` tests for the helpers. Run `node --test extensions/` (Node 22.18+ strips TS types; keep tests free of Pi imports). |
| `extensions/shell-focus.ts` | Pure helpers for feature 3: which overlay an `interactive_shell` call opens and who drives it, reading the overlay state from pi-interactive-shell's coordinator, and `ShellWatch`. No Pi imports. |
| `extensions/shell-focus.test.ts` | `node:test` tests for those helpers. |
| `extensions/steery-needs.ts` | Pure helpers for feature 4: where the Steery panel's `needs.json` is, and the label it gives this session. No Pi imports. |
| `extensions/steery-needs.test.ts` | `node:test` tests for those helpers. |

## Feature 1: ask_user blocked bridge

`pi-ask-user` emits `pi.events.emit("herdr:blocked", { active: true, label })` before opening its overlay and `{ active: false }` in `finally`. The bridge listens and uses Pi's official blocked path instead of writing the root record itself:

- On the first `active: true` it calls `ctx.ui.custom(factory, { overlay: true, overlayOptions: { nonCapturing: true, visible: () => false }, blocked: { kind: "question", message: label || "Waiting for user response" } })`. The factory returns `{ render: () => [], invalidate() {} }` and keeps `done`.
- On the matching `active: false` it calls `done()`. Events are reference counted; only 0->1 opens and 1->0 closes.
- The bus event carries no ctx, so the latest ctx is kept from `session_start`, `tool_call` and `tool_execution_start`.
- Nothing happens if `ctx.hasUI` is false or `ui.custom` returns `undefined` (RPC/print).
- The blocker is released on `agent_settled` (safety net) and `session_shutdown` (covers session switch).

Why this is safe for focus (checked in pi-tui `tui.js`, `showOverlay`): `nonCapturing` overlays are never focused, `getTopmostVisibleOverlay` skips them, and `visible: () => false` makes them invisible. The overlay that `pi-ask-user` opens next records the editor as its `preFocus`, so it receives keys and focus returns to the editor on close. Pi's interactive mode removes the blocked source when `done` runs.

Do not write the root record (`state=blocked` without `id`) from this extension: Pi's `ProgramStatusReporter` owns it.

## Feature 2: foreground subagent records

Foreground `pi-subagents` runs are not reported by `pi-subagents` (it reports background runs as `subagents/<run>`). Their progress arrives as `tool_execution_update` events of the `subagent` tool with `partialResult.details`.

- Record id: `subagents-fg/<first 12 alphanumerics of details.runId>.<index>` (falls back to the tool call id when `runId` is missing). Segment is at most 32 characters; `.` appears only as the separator.
- Sequence: `ESC ] 7501 ; state=<s> : id=<id> : app=pi-subagents : title=<b64> : msg=<b64> ESC \`. Text is stripped of control characters, then base64 of UTF-8, capped at 192 bytes (title) and 2048 bytes (msg) without splitting a character. Clear: `state=clear:id=<id>`.
- State: `pending`/`running` -> `working`, `completed` -> `done`, `failed` -> `error`, `detached` -> `idle`.
- Title is the agent name. Message: working `Running <currentTool>` or `Running`, done `Finished`, error `Failed`, idle `Detached`. Task/prompt text never goes into a record.
- Updates use `details.progress[]` only: result rows are placeholders (`exitCode: 0`) while a child runs. A record is written only when its sequence changed.
- `tool_execution_end`: result rows win (`error` or non-zero `exitCode` -> error, `detached` -> idle, else done); children still working are settled from `isError`.
- Calls whose details have `background: true` or an `asyncId` are skipped (`pi-subagents` reports those).
- Finished records are cleared 5 minutes later (unref'd timer, cancelled if the child works again). All are cleared on `session_shutdown`. All current records are re-sent on `SIGCONT` (Pi clears records on Ctrl+Z).
- Gating matches `pi-subagents`: `ctx.hasUI`, `ctx.mode === "tui"`, stdout is a TTY, `TERM !== "dumb"`, `PI_PROGRAM_STATUS !== "0"`. Otherwise the feature is inert.

## Feature 3: interactive shell waiting on the user

pi-interactive-shell 0.18 returns from `interactive_shell` right after opening its overlay, so Pi's turn ends and Herdr showed `done` while the shell waited for the user. The bridge reports Pi as blocked (`question`, message `Interactive shell waiting for input`) while the overlay is open, focused, and driven by the user. It uses a second blocker overlay, made the same way as feature 1's, so both can be open at once (Pi keeps one blocked source per overlay).

- pi-interactive-shell has no focus event. Its coordinator lives on `globalThis.__piInteractiveShellCoordinatorV1` (kept there to survive `/reload`); the bridge polls `isOverlayOpen()` and `isOverlayFocused()` every 500 ms (unref'd interval, started on `session_start` when `ctx.hasUI`, stopped on `session_shutdown`). Without the coordinator, or if a method throws, the overlay counts as closed.
- Who drives an overlay is set when it opens. If an `interactive_shell` call is running (from `tool_execution_start`), it takes that call's mode: no mode or `interactive` -> user, `hands-free` or `dispatch` -> agent. Calls with `sessionId`, `background: true` or `mode: "monitor"` open no overlay and are ignored. An overlay opened with no call running (`/spawn`, the spawn shortcut) is the user's.
- `interactive-shell:update` events switch the driver: `user-takeover` -> user, `agent-resumed` -> agent (hands-free only; pi-interactive-shell sends no event for a dispatch takeover).
- `tool_execution_end` of `interactive_shell` polls once before forgetting the call, so a call that opened nothing cannot hand its mode to a later overlay.
- Ignored on purpose: whether the program in the shell is actually waiting (a busy command in a focused interactive overlay also counts), and the exit countdown (blocked until the overlay closes).

## Feature 4: a Steery session waiting on its person

Steery's pi extension reports to Steery, not to Herdr, so a pi tab whose Steery session raised a request kept Herdr's `working` or `done`. The Steery panel (`packages/steery`, see `docs/agents/steery.md`) writes `<app home>/data/steery/needs.json`: `{ at, sessions: { <external id>: label } }`, the sessions on this computer whose standing is `needs_human`, labeled with their newest open request.

- Started on `session_start` when `ctx.hasUI` and `HC_TERMINAL_ID` is set (a Herdr terminal); stopped on `session_shutdown`. Polls the file every 3 s (unref'd interval).
- pi's session id (`ctx.sessionManager.getSessionId()`) is Steery's `external_id` for pi.
- Listed: a third blocker, `Steery: <label>`; a new label closes and reopens it. A list older than 90 s (the panel writes it again every 30 s) counts as empty: Herdr closed, or the panel stopped.
- The app home is `HERDR_APP_HOME`, else `~/.config/herdr-app`.

## Behavior to preserve

- Never write the root record; always go through `ui.custom(..., { blocked })`.
- The blocker overlays must stay `nonCapturing` and invisible: the shell overlay must keep its focus while one is open. The ask refcount must never go negative.
- Feature 3 reads pi-interactive-shell's coordinator and never calls anything that changes it.
- Feature 4 only reads `needs.json`; a stale list never blocks.
- Never put task or prompt text in a record.
- Keep id segments within 32 characters and `.` only as separator.
- Write only on change; clear timers must stay `unref()`'d.
- Print mode and RPC must stay inert.

## Testing

- `node --test extensions/`: 24 tests pass (13 program-status, 9 shell-focus, 2 steery-needs).
- Feature 4, live: a session waiting on its person (`needs_human`, one open request) opened in a Herdr tab with `pi --session <id>`; `hc get --json` showed `"status":{"app":"pi","kind":"question","msg":"Steery: <the request's title>","state":"blocked"}`.
- Load check: `pi -e <repo>/extensions/herdr-bridge.ts --no-session --model anthropic/claude-haiku-5-5 --thinking low -p "say ok"` prints `ok` with no extension error.
- End-to-end in a herdr-core terminal (`hc run --bg --json --no-notify --name konf-bridge-test --cwd <tmp> -- pi -e <repo>/extensions/herdr-bridge.ts --no-session ...`):
  - After asking for an `ask_user` call, `hc get --json` showed `"status":{"app":"pi","kind":"question","msg":"Waiting for user response","state":"blocked"}`. `hc keys ... enter` answered the prompt (the overlay received the key) and the status went to `working`, then `done`.
  - After a foreground `subagent` call (scout, async false), `records` held `"subagents-fg/<12 chars>.0":{"app":"pi-subagents","msg":"Running","state":"working","title":"scout"}` and then `{"msg":"Finished","state":"done",...}`.
  - `hc kill` and `hc rm` cleaned the terminal up.
- End-to-end for feature 3, same setup (pi-interactive-shell 0.18.0):
  - After an `interactive_shell` call `{ command: "cat" }`: `blocked` with `Interactive shell waiting for input`. `Alt+Shift+F` (unfocus) -> `done`, again (focus) -> `blocked`. Typed keys still reached `cat`. Cancelling the session from the `Ctrl+Q` menu -> `done`.
  - After `{ command: "cat", mode: "hands-free" }`: `done` while the agent drives. A typed key (takeover) -> `blocked`, `Ctrl+G` (back to the agent) -> not blocked.
- Not covered by an automated run: the 5-minute clear timer, `SIGCONT` resend, the error/detached paths (covered only by helper unit tests), nested/overlapping blocked events, an `ask_user` prompt over a focused shell, and shells opened with `/spawn` or `attach`.
