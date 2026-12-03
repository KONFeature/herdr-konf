# `librechat`

Our own mod (not a fork): chat with LibreChat agents in a side panel. What it does for people is in `packages/librechat/RECIPE.md`. This file covers how it works and what to keep.

## What is where

| File | What it does |
|---|---|
| `main.js` | Picks the view from `props().view`: none → `Panel`, `"server"` → `ServerDialog`. A `mod.open` copy (props `{overlay}` only) on a layout with a LibreChat block runs `dockToggle()` and closes itself. |
| `panel.js` | The list (recent chats, each server's agents) and the routing to a chat (`view`: the open chat's id). It holds the chats in memory (`chats`), loads agents (`loadAgents`, cached in `localStorage`), and its `changed()` is turns.js's callback: redraw, stick to the bottom, mark unread, `announce()` when hidden. |
| `chat.js` | `ChatView`: one chat's header, messages and composer. The composer is a `TextareaState` made in `open()` (never in `render`), one per open chat, with drafts kept per chat. `toBottom()` sets `pin`, and the next `render` scrolls to the bottom marker. |
| `turns.js` | `Turns`: `send()` pushes the user message and a `starting` turn, starts the run, saves; `follow()` reads the run's file as it grows and folds the new events; `stop()`; `resume()` for runs an earlier copy started. `serialize()` is what goes on disk. |
| `stream.js` | The run's files: `start()` writes the request and a header file, then runs `RUN_SH`; `read()`, `alive()` (`kill -0`), `stop()` (`kill`), `clean()`. |
| `api.js` | `GET /api/agents/v1/models` through `fetch`, errors through `errorMessage`. |
| `server-dialog.js` | Add, edit, remove a server. Save checks the key with `api.agents()` before storing anything. |
| `store.js` | Servers in shared `librechat.servers` (`{id, name, url, rev}`); keys in `<app home>/data/librechat/tokens.json` by server id (compare-and-swap writes); chats in `data/librechat/chats/<id>.json`; `makePrivate()` (folders 700, key file 600). |
| `model.js` | The pure rules, tested by `model.test.mjs`: `normalizeUrl`, `parseSse`/`foldEvents`/`finishTurn` (the stream), `sendRequest` (continuation and replay), `errorMessage`, `enterToSend`, the dock helpers, `RUN_SH`. |
| `ui.js` | Buttons, icon buttons, agent tiles, text fields. Icons: `mods/workspace-chrome/*.svg` (shipped with Herdr) and this mod's Lucide SVGs. |

## Behavior to preserve

- **Keys never go in shared state**: `shared.json` is mode 644. Servers carry an `id` and chats and keys refer to it, so a rename moves nothing.
- **A turn streams through a background curl, not `fetch`**: Herdr's `fetch` only has `text()` (the whole body, at the end), and `exec` returns when its program ends, after 10 minutes at most. `RUN_SH` returns at once and leaves `curl -N` under `nohup`. That curl outlives the copy, a layout switch and a quit of Herdr. `resume()` follows any turn saved as `running` with a `run` id. Tested: a background process started this way survives `exec` returning.
- **The key never shows in `ps`**: curl reads it from `-H @<run>.h`, which a background `sleep 2; rm` deletes. The runs folder is 700.
- **`store: true` on every request, `previous_response_id` = the last turn that is `completed` and `stored`** (`lastResponseId`). LibreChat stores nothing without `store: true`, and a stored response is what `previous_response_id` can continue. The final event's `response.store` says whether it really did: a server can answer `false` anyway (seen with 0.8.9-rc1 on a standalone MongoDB). The exchanges since the last stored response then go again as `input` items (`{type: "message", role, content}`, text only, the last 20). The agent keeps its tool results only through a stored response.
- **Folding is incremental**: `follow()` keeps the offset of the first incomplete event (`parseSse(...).next`) and folds only new events into the live turn. `response.output_text.done` and `output_item.done` replace the text with the server's own. A final `response.completed` fills the items only when no delta came.
- **Tool calls pair by `call_id`**: `function_call` items become tool rows, and a `function_call_output` with the same `call_id` marks the row done with its output. Outputs are clipped (4000 characters live, 2000 on disk).
- **The end of a turn comes from curl's exit file**, not from `response.completed`: the stream can end without a final event (an HTTP error answers JSON, a dropped connection). `finishTurn` turns the HTTP status, curl's exit code and its stderr into one line. Stop sets `msg.cancelled` before the kill, so the end reads *Stopped.* and not as a failure. A run that writes nothing is checked every 10 s with `kill -0`, so a dead curl doesn't leave the turn spinning forever.
- **Drawing only when shown**: `changed()` calls `cx.notify()` only while the panel shows. A hidden turn is read every second rather than every 250 ms. An answer that ends unseen marks its chat unread. It posts a notification only when the panel (or the window) is hidden: the notification's action is `mod.open`, which would hide a panel that already shows.
- **Enter**: the field may put its new line in before it reports `submit`. `enterToSend` removes the one before the caret, and Shift+Enter (`e.shift`) keeps it.
- **A chat without messages is never saved**, and the list forgets it when you leave it (`forgetEmpty`).
- **`workspace.panels`**: the docked copy adds its block id once, as Atelier does, so `tabs-names` restores it per space. This repository's `tabs-names` fork draws the tab bar's LibreChat button from the same block (`docs/agents/tabs-names.md`).

## Tried and not tried

- Tried live against two LibreChat servers (v0.8.9 with a replica-set MongoDB, and v0.8.9-rc1 on a standalone one), driven through a throwaway `nextCommand` hook in the installed copy (since removed), with `herdr-app shot`:
  - the list with both servers' agents, and the tab bar's button highlighted;
  - an empty chat, and a turn streaming in as Markdown (*Sending*, *Waiting for the agent*, then the text) with Copy;
  - a follow-up continued with `previous_response_id`, where the agent remembered the first message;
  - a tool call as a card with its intent and a check, opened to its arguments and result;
  - Stop: the turn saved as `cancelled` and the run's files cleaned up;
  - a chat reopened after a reload of the mod, and a turn that ended while the panel was hidden.
- With `curl` alone: errors (`401 invalid_api_key`, `404 model_not_found`, `response_not_found` for a response that wasn't stored), and the replay answering from resent exchanges on the server that stores nothing.
- Unit tests run `RUN_SH` against a local Python server: streaming, a 401, a kill, and the header file removed.
- Not tried by hand: clicks, typing and hovers (whether Enter in the field sends, Shift+Enter, the Send button, the fold chevrons, Delete's second click, the server dialog's fields), the notification on screen, a turn picked up after quitting Herdr, a turn longer than a few seconds of tool calls, Linux.
