# LibreChat

Chat with the agents of your [LibreChat](https://www.librechat.ai) servers from a side panel in Herdr, beside your terminals. The panel lists each server's agents and your recent chats. A chat streams the agent's answer as it comes, with the tools it calls, through LibreChat's [Agents API](https://www.librechat.ai/docs/features/agents_api), as you.

## What you see

A panel, **LibreChat**, in two views.

**The list.** A 40px header: a speech-bubble icon, *LibreChat*, a reload button (a spinner while it reloads) and **+** to add a server. Under it:

- **Recent chats** (when there are some): the five most recent, then *N more*. Each row shows the agent's tile (its initials on a tint of a color picked from its name), the chat's title (its first message, 60 characters at most), and `agent · server · 5m` under it. On the right: a spinner while it answers, a dot in the done color when an answer came in that you haven't opened, a red dot when its last turn failed.
- **Agents**: one section per server. Its 34px row has a chevron (click the row to fold the section), its name, its address and a gear to edit it. Then its agents: tile, name, and the first line of the description (the whole description in the tooltip). If the server refuses the key, the error shows in red with **New key**.

**A chat.** A 44px header: back (with a dot when another chat has an unread answer), the agent's tile, its name over `server · title`, then **New chat** (same agent), **Open in LibreChat** (a new chat with this agent in the browser) and **Delete** (click twice; off while it answers). Then the messages:

- yours: *You* over a bubble with your text;
- the agent's: its tile and name, with a spinner and what it is doing while it answers (*Sending*, *Waiting for the agent*, *Using linear list issues*, *Thinking*, *Writing*). Then, in the order they came: each **tool call** as a small card (wrench, the tool's name in words, the call's *intent* when the tool takes one, a spinner or a check; click it to see the arguments and the result as code), **Thinking** (folded), files the agent made (they open in the browser), and the answer in Markdown, selectable. Under a finished answer: **Copy**. A failed turn shows its error in a red box (with **New chat** when the server no longer has the conversation). A stopped one says *Stopped.*

At the bottom: a text field that grows to 8 lines, the hint `↩ send · ⇧↩ new line` (what the agent is doing while it answers), and **Send**, or **Stop** while it answers.

An empty chat shows the agent's tile, name and description.

## How it behaves

- **Starting a chat**: click an agent. Nothing is saved until you send something. Click a recent chat to go back to it, with what you had typed and not sent.
- **Sending**: Enter sends, Shift+Enter adds a line, Cmd+Enter sends too. One turn at a time per chat. You can start or open other chats meanwhile, even on another server: each streams on its own.
- **The conversation**: each message is a `POST /api/agents/v1/responses` with `store: true`, and the next one passes the last stored response as `previous_response_id`. The server keeps the conversation (the agent still has its earlier tool results) and it is saved in your LibreChat account. A server that answers `store: false` keeps nothing; then the next message carries the earlier questions and answers as text.
- **Stop** ends the request. LibreChat stops the run, and the turn shows *Stopped.*
- **While you look elsewhere**: a turn keeps streaming when you go back to the list, open another chat, hide the panel or switch spaces. When it ends unseen, its chat gets a dot. If the panel was hidden (or the window was), Herdr also posts a notification (*Helper answered* and the start of the answer) and plays the done sound. Clicking the notification shows the panel.
- **Across reloads**: a turn keeps going if the mod reloads, you switch layouts or you quit Herdr. The next copy picks it up and shows the whole answer. A turn cut by a restart of the computer or a lost connection says so.
- **Agents** load when the panel first shows, and again every 10 minutes while it shows (reload button: at once). The last list shows at once from a cache.
- **Keys**: `Cmd+Shift+C` (palette: **LibreChat Agents**) shows the panel, and hides it when it shows. On a layout without a LibreChat block it opens the panel as a dialog. With this repository's [`tabs-names`](../tabs-names/RECIPE.md), the tab bar has a **LibreChat** button too.

## Adding a server

The **+** in the panel's header. Paste its **address** (`chat.example.com`; a pasted chat URL works too) and an **Agent API key**. In LibreChat it is under Settings › Data & Privacy › Agent API Keys › Manage › Create API Key. If that row is missing, your role may not use the Agents API: an admin turns on `interface.remoteAgents`. The **name** comes from the address (`chat.acme.dev` → `acme`) unless you type one. **Save** checks the key against the server and closes.

You see the agents the key can call: your own, and other people's that are shared with you for **Remote Access** (the globe in the Agent Builder; normal sharing isn't enough).

The gear edits a server: a new address, a new key (empty keeps the old one), another name. **Remove** forgets the server, its key and the chats Herdr kept with it. LibreChat keeps its own copies.

## Built from

Install `mods/librechat/` and put a block for it in your layout. This repository's `herdr-konf` layout has it as the `librechat` child of the right panel's stack, beside Files, Git, Search and Atelier:

```json
{ "id": "librechat", "type": "block", "content": { "mod": "librechat" } }
```

`keys.json` binds `cmd-shift-c` to `mod.open:librechat`.

- Servers (`{id, name, url}`) are in Herdr's shared state (`librechat.servers`). Keys are in `<app home>/data/librechat/tokens.json`, mode 600 in a 700 folder, never in shared state. Chats are one JSON file each in `data/librechat/chats/`.
- The agents come from `GET /api/agents/v1/models` (`fetch`).
- A turn streams through `curl`. Herdr's `fetch` gives the body only once it is complete, and `exec` waits for its program for at most 10 minutes. So a short `sh` program starts `curl -N` in the background and returns. curl writes the event stream to `data/librechat/runs/<run>.sse`, and its status, errors, pid and exit code next to it. The panel reads the file every 250 ms while it shows (every second when hidden) and folds the Open Responses events (`response.output_item.added`, `response.output_text.delta`, `response.function_call_arguments.*`, `response.completed`, `response.failed`, `error`, `librechat:attachment`) into the message. curl reads the key from a header file, which is deleted two seconds later, so the key never shows in `ps`.
- The panel adds its block's id to the shared `workspace.panels` list, so the tab bar brings it back with its space.
- `model.js` holds the pure logic (addresses, the stream's folding, errors, the request, the replay, the layout toggle, the curl program), with `model.test.mjs`. The test runs the curl program against a local Python server.

## Watch out

- The key acts as you: anything you can do with an agent, a holder of the key can. It sits in a file only your user can read.
- It needs `curl` and `sh` (macOS and Linux have them).
- The Agents API reaches **agents** only, not a server's plain models or presets.
- An agent that, in the web chat, hands work to specialists in the background and reports later can't report later here. Only the answer to your message comes back.
- Tools that need approval (or an Ask User question) are blocked over the API. That is LibreChat's rule for API calls. Admins allow the tools an API caller may run.
- A server that doesn't store responses (seen: LibreChat 0.8.9-rc1 on a standalone MongoDB) keeps nothing between turns. The text of the earlier exchanges goes again (the last 20), but not the agent's tool results.
- Only the answer's text and tool calls come back. Charts or files the agent's code makes open in the browser, signed in to LibreChat.
- A run is cut after 30 minutes (curl's `--max-time`). LibreChat may cut it sooner.

## Done when

Add a server with its address and a key: its agents list, with their descriptions. Click one and send *what can you help with?*: the answer streams in as Markdown, and **Copy** copies it. Ask something that needs a tool: a tool card shows a spinner, then a check, and opens to its arguments and result. Send a follow-up that refers to the first answer: the agent knows it. Send a long request and press **Stop**: it says *Stopped.* Hide the panel while an answer comes: a notification says the agent answered. Reload the mod while an answer streams: once back, the chat shows the whole answer.
