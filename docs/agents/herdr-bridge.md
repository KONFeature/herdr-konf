# Herdr bridge (Pi extension)

Makes the Herdr desktop app (herdr-app and the `hc` CLI of herdr-core) see two things that Pi alone does not report:

1. A `pi-ask-user` prompt as a **blocked** agent (kind `question`).
2. **Foreground** `pi-subagents` children as OSC 7501 sub-records (`subagents-fg/<run>.<index>`).

Load it with `pi -e <repo>/extensions/herdr-bridge.ts` (Pi loads `.ts` directly), or list it in Pi's `extensions` setting.

## Files

| File | Role |
| --- | --- |
| `extensions/herdr-bridge.ts` | Default export `function (pi: ExtensionAPI)`. Event wiring, blocker overlay, record bookkeeping and timers. |
| `extensions/program-status.ts` | Pure helpers: sanitizing and base64 encoding, record ids, state/message mapping, record and clear sequences, extraction of children from `subagent` tool details, gating. No Pi imports. |
| `extensions/program-status.test.ts` | `node:test` tests for the helpers. Run `node --test extensions/` (Node 22.18+ strips TS types; keep tests free of Pi imports). |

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

## Behavior to preserve

- Never write the root record; always go through `ui.custom(..., { blocked })`.
- The blocker overlay must stay `nonCapturing` and invisible, and its refcount must never go negative.
- Never put task or prompt text in a record.
- Keep id segments within 32 characters and `.` only as separator.
- Write only on change; clear timers must stay `unref()`'d.
- Print mode and RPC must stay inert.

## Testing

- `node --test extensions/`: 13 tests pass.
- Load check: `pi -e <repo>/extensions/herdr-bridge.ts --no-session --model anthropic/claude-haiku-5-5 --thinking low -p "say ok"` prints `ok` with no extension error.
- End-to-end in a herdr-core terminal (`hc run --bg --json --no-notify --name konf-bridge-test --cwd <tmp> -- pi -e <repo>/extensions/herdr-bridge.ts --no-session ...`):
  - After asking for an `ask_user` call, `hc get --json` showed `"status":{"app":"pi","kind":"question","msg":"Waiting for user response","state":"blocked"}`. `hc keys ... enter` answered the prompt (the overlay received the key) and the status went to `working`, then `done`.
  - After a foreground `subagent` call (scout, async false), `records` held `"subagents-fg/<12 chars>.0":{"app":"pi-subagents","msg":"Running","state":"working","title":"scout"}` and then `{"msg":"Finished","state":"done",...}`.
  - `hc kill` and `hc rm` cleaned the terminal up.
- Not covered by an automated run: the 5-minute clear timer, `SIGCONT` resend, the error/detached paths (covered only by helper unit tests), and nested/overlapping blocked events.
