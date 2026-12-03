// The LibreChat mod's rules, without host calls (node --test loads this file).

// ── servers ────────────────────────────────────────────────────────────────

/** `chat.example.com`, `https://chat.example.com/c/new`, `…/api/agents/v1` →
 *  `https://chat.example.com`; null when it isn't an http(s) address. A path other than the
 *  app's own (`/c/…`, `/api/…`) is kept: LibreChat can be served under one. */
export function normalizeUrl(input) {
  let text = String(input ?? "").trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  const m = text.match(/^(https?):\/\/([a-z0-9.-]+(?::\d{1,5})?)(\/[^\s?#]*)?(?:[?#]\S*)?$/i);
  if (!m) return null;
  const path = (m[3] ?? "").replace(/\/(?:c|api|agents|login|search|d)(?:\/.*)?$/, "").replace(/\/+$/, "");
  return `${m[1].toLowerCase()}://${m[2].toLowerCase()}${path}`;
}

/** Where the Agents API lives on a server. */
export const apiBase = (url) => `${url}/api/agents/v1`;

/** Its page in the browser: a new chat with this agent. */
export const agentPage = (url, agentId) => `${url}/c/new?agent_id=${encodeURIComponent(agentId)}`;

const GENERIC_LABELS = new Set(["librechat", "chat", "www", "app", "ai", "llm", "gpt", "api"]);

/** A short label for a new server: the host's own name (`chat.acme.dev` → `acme`). */
export function suggestedName(url, taken = []) {
  const host = String(url ?? "").replace(/^[a-z]+:\/\//i, "").split(/[/:]/)[0];
  const labels = /^[\d.]+$/.test(host) || host === "localhost" ? [] : host.split(".").slice(0, -1).filter((l) => !GENERIC_LABELS.has(l));
  const base = (labels.at(-1) ?? "").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20) || "librechat";
  let name = base;
  for (let i = 2; taken.includes(name); i++) name = `${base}-${i}`;
  return name;
}

export function serverNameError(name) {
  if (!name) return "Give it a short name, like work";
  if (name.length > 24) return "At most 24 characters";
  return null;
}

// ── agents ─────────────────────────────────────────────────────────────────

/** `GET /models` → `[{ id, name, description }]`, by name. */
export function agentList(body) {
  const data = Array.isArray(body?.data) ? body.data : [];
  return data
    .filter((m) => m && typeof m.id === "string")
    .map((m) => ({ id: m.id, name: String(m.name || m.id), description: String(m.description ?? "").trim() }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** `Acme Data` → `AD`, `helper` → `H`. */
export function initials(name) {
  const words = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0][0]).toUpperCase();
}

/** A stable small number for a name, to pick its tile's color. */
export function hue(name, count = 6) {
  let h = 0;
  for (const ch of String(name ?? "")) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h % count;
}

// ── errors ─────────────────────────────────────────────────────────────────

/** A LibreChat error answer (`{ error: { message, code } }`) or anything else → one line. */
export function errorMessage(status, text) {
  let message = "", code = "";
  try {
    const body = JSON.parse(text);
    const e = body?.error;
    message = (typeof e === "string" ? e : e?.message) || body?.message || "";
    code = (typeof e === "object" && e?.code) || "";
  } catch {
    message = String(text ?? "").trim().slice(0, 200);
  }
  if (status === 401) return "The server refused the API key. Make a new one in LibreChat: Settings › Data & Privacy › Agent API Keys.";
  if (status === 403) {
    if (/remote access/i.test(message)) return "This agent isn't shared with you for remote access. Its owner turns it on with Remote Access (the globe) in the Agent Builder.";
    return `Your LibreChat role may not use the Agents API${message ? ` (${message})` : ""}.`;
  }
  if (code === "response_not_found" || /response not found/i.test(message)) return "The server no longer has this conversation. Start a new chat.";
  if (code === "model_not_found") return "This agent is gone, or not shared with you for remote access.";
  if (status === 429) return `Too many requests${message ? `: ${message}` : ""}. Try again in a moment.`;
  return message ? `${message} (${status})` : `The server answered ${status}`;
}

// ── a turn: the Open Responses stream, folded ───────────────────────────────

/** Complete Server-Sent Events in `text` from `from` on → their JSON data, and where the
 *  next event starts. `[DONE]` and lines that aren't JSON are skipped. */
export function parseSse(text, from = 0) {
  const events = [];
  let at = from;
  const s = String(text ?? "");
  for (;;) {
    const lf = s.indexOf("\n\n", at), crlf = s.indexOf("\r\n\r\n", at);
    const end = lf === -1 ? crlf : crlf === -1 ? lf : Math.min(lf, crlf);
    if (end === -1) break;
    const block = s.slice(at, end);
    at = end + (end === crlf ? 4 : 2);
    const data = block.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).replace(/^ /, "")).join("\n");
    if (!data || data === "[DONE]") continue;
    try {
      events.push(JSON.parse(data));
    } catch {}
  }
  return { events, next: at };
}

export const emptyTurn = () => ({ responseId: null, status: "running", items: [], error: null, usage: null, stored: false });

const MAX_TOOL_TEXT = 4000;
const clip = (text, max = MAX_TOOL_TEXT) => {
  const s = typeof text === "string" ? text : text == null ? "" : JSON.stringify(text);
  return s.length > max ? `${s.slice(0, max)}…` : s;
};
const messageText = (item) => (item?.content ?? []).filter((c) => c?.type === "output_text" || c?.type === "refusal")
  .map((c) => c.text ?? c.refusal ?? "").join("");
const reasoningText = (item) => [...(item?.summary ?? []), ...(item?.content ?? [])].map((c) => c?.text ?? "").filter(Boolean).join("\n\n");

/** Adds one output item (from `output_item.added`/`.done`, or a final `output`). */
function addItem(turn, item, done) {
  if (!item?.type) return;
  const find = (kind, id) => turn.items.find((i) => i.kind === kind && i.id === id);
  if (item.type === "message") {
    const text = messageText(item);
    const have = find("text", item.id);
    if (have) { if (done || text.length > have.text.length) have.text = text; }
    else turn.items.push({ kind: "text", id: item.id, text });
  } else if (item.type === "function_call") {
    const have = find("tool", item.id) ?? turn.items.find((i) => i.kind === "tool" && i.callId === item.call_id);
    if (have) {
      if (item.arguments) have.args = clip(item.arguments);
      if (item.name) have.name = item.name;
    } else turn.items.push({ kind: "tool", id: item.id, callId: item.call_id ?? null, name: item.name ?? "tool", args: clip(item.arguments ?? ""), output: null, done: false });
  } else if (item.type === "function_call_output") {
    const tool = turn.items.find((i) => i.kind === "tool" && i.callId && i.callId === item.call_id);
    if (tool) { tool.output = clip(item.output); tool.done = true; }
    else turn.items.push({ kind: "tool", id: item.id, callId: item.call_id ?? null, name: "tool", args: "", output: clip(item.output), done: true });
  } else if (item.type === "reasoning") {
    const text = reasoningText(item);
    const have = find("reasoning", item.id);
    if (have) { if (done || text.length > have.text.length) have.text = text; }
    else turn.items.push({ kind: "reasoning", id: item.id, text });
  }
}

function deltaTo(turn, kind, id, delta) {
  let item = turn.items.find((i) => i.kind === kind && i.id === id);
  if (!item) turn.items.push((item = { kind, id, text: "" }));
  item.text += delta ?? "";
}

const errorOf = (e) => {
  const err = e?.error ?? e?.response?.error;
  if (!err) return null;
  return typeof err === "string" ? err : err.message || err.code || JSON.stringify(err);
};

/** Folds stream events into `turn` (changed in place, and returned). */
export function foldEvents(events, turn = emptyTurn()) {
  for (const e of events ?? []) {
    switch (e?.type) {
      case "response.created":
      case "response.in_progress":
        turn.responseId = e.response?.id ?? turn.responseId;
        break;
      case "response.output_item.added":
        addItem(turn, e.item, false);
        break;
      case "response.output_item.done":
        addItem(turn, e.item, true);
        break;
      case "response.output_text.delta":
      case "response.refusal.delta":
        deltaTo(turn, "text", e.item_id, e.delta);
        break;
      case "response.output_text.done": {
        const item = turn.items.find((i) => i.kind === "text" && i.id === e.item_id);
        if (item && typeof e.text === "string") item.text = e.text;
        break;
      }
      case "response.reasoning.delta":
        deltaTo(turn, "reasoning", e.item_id, e.delta);
        break;
      case "response.function_call_arguments.delta": {
        const tool = turn.items.find((i) => i.kind === "tool" && i.id === e.item_id);
        if (tool) tool.args = clip(tool.args + (e.delta ?? ""));
        break;
      }
      case "response.function_call_arguments.done": {
        const tool = turn.items.find((i) => i.kind === "tool" && (i.id === e.item_id || (e.call_id && i.callId === e.call_id)));
        if (tool && typeof e.arguments === "string") tool.args = clip(e.arguments);
        break;
      }
      case "librechat:attachment": {
        const a = e.attachment ?? {};
        turn.items.push({ kind: "file", id: a.file_id ?? `file-${turn.items.length}`, name: a.filename ?? "file", url: a.url ?? null });
        break;
      }
      case "response.completed":
      case "response.failed":
      case "response.incomplete": {
        const r = e.response ?? {};
        turn.responseId = r.id ?? turn.responseId;
        if (!turn.items.some((i) => i.kind === "text" || i.kind === "tool")) for (const item of r.output ?? []) addItem(turn, item, true);
        turn.usage = r.usage ?? turn.usage;
        turn.stored = r.store === true;
        turn.status = e.type === "response.completed" ? "completed" : e.type === "response.failed" ? "failed" : "incomplete";
        if (e.type === "response.failed") turn.error = errorOf(e) ?? "The agent failed.";
        if (e.type === "response.incomplete") turn.error = `Stopped early${r.incomplete_details?.reason ? ` (${r.incomplete_details.reason})` : ""}.`;
        for (const t of turn.items) if (t.kind === "tool" && turn.status === "completed") t.done = true;
        break;
      }
      case "error":
        turn.status = "failed";
        turn.error = errorOf(e) ?? e?.message ?? "The agent failed.";
        break;
    }
  }
  return turn;
}

/** The turn once its curl ended: what to say when the stream stopped without a final event.
 *  `http`: the status curl saw (0 when it never got one); `exit`: curl's exit code; `body`:
 *  what it wrote (the error answer, when not 200); `cancelled`: Stop was pressed. */
export function finishTurn(turn, { http, exit, stderr, body, cancelled }) {
  if (turn.status !== "running") return turn;
  if (cancelled) {
    turn.status = "cancelled";
    return turn;
  }
  if (http && http !== 200) {
    turn.status = "failed";
    turn.error = errorMessage(http, body);
  } else if (exit) {
    turn.status = "failed";
    const why = String(stderr ?? "").replace(/^curl: \(\d+\)\s*/, "").trim();
    turn.error = exit === 28 ? "No answer in time: the request was cut after 30 minutes." : `The connection broke${why ? `: ${why}` : ` (curl exit ${exit})`}.`;
  } else {
    turn.status = "failed";
    turn.error = "The stream ended without an answer.";
  }
  return turn;
}

/** `linear_list_issues_mcp_ticketing` → `{ name: "linear list issues", group: "ticketing" }`,
 *  with the call's `intent` (LibreChat's MCP tools take one) when its arguments have it. */
export function toolLabel(tool) {
  const raw = String(tool?.name ?? "tool");
  const m = raw.match(/^(.*)_mcp_([A-Za-z0-9-]+)$/);
  const name = (m ? m[1] : raw).replace(/_+/g, " ").trim() || raw;
  let intent = null;
  try {
    const args = JSON.parse(tool?.args || "{}");
    if (typeof args?.intent === "string" && args.intent.trim()) intent = args.intent.trim();
  } catch {}
  return { name, group: m ? m[2] : null, intent };
}

/** A tool's arguments or result as a code block: pretty JSON when it parses, else the text. */
export function codeBlock(text) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object") return fenced(JSON.stringify(value, null, 2), "json");
  } catch {}
  return fenced(String(text ?? ""));
}

/** Text in a Markdown code block whose fence no backtick run inside can close. */
export function fenced(text, lang = "") {
  const s = String(text ?? "");
  const longest = Math.max(0, ...(s.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${s}\n${fence}`;
}

/** The answer's text, for Copy and for a notification. */
export const turnText = (turn) => (turn?.items ?? []).filter((i) => i.kind === "text").map((i) => i.text.trim()).filter(Boolean).join("\n\n");

/** What a tool row says it is doing. */
export function turnActivity(turn) {
  const tools = (turn?.items ?? []).filter((i) => i.kind === "tool");
  const open = tools.filter((t) => !t.done).at(-1);
  if (open) return `Using ${toolLabel(open).name}`;
  if (!turnText(turn)) return tools.length ? "Thinking" : "Waiting for the agent";
  return "Writing";
}

/** What a message keeps on disk: no stream offsets, tool outputs clipped. */
export function storedTurn(turn) {
  return {
    responseId: turn.responseId,
    status: turn.status,
    stored: turn.stored,
    error: turn.error,
    usage: turn.usage ? { input: turn.usage.input_tokens ?? turn.usage.input ?? 0, output: turn.usage.output_tokens ?? turn.usage.output ?? 0 } : null,
    items: turn.items.map((i) => (i.kind === "tool" ? { ...i, args: clip(i.args, 2000), output: i.output == null ? null : clip(i.output, 2000) } : { ...i })),
  };
}

// ── chats ──────────────────────────────────────────────────────────────────

export function randomId(bytes) {
  const b = bytes ?? Array.from({ length: 9 }, () => Math.floor(Math.random() * 256));
  return Array.from(b, (x) => x.toString(36).padStart(2, "0")).join("").slice(0, 16);
}

export function newChat({ server, agent, id = randomId(), now = Date.now() }) {
  return { id, server, agent: { id: agent.id, name: agent.name }, title: "", created: now, updated: now, messages: [] };
}

/** The first line of the first message, at most 60 characters. */
export function chatTitle(text) {
  const line = String(text ?? "").trim().split("\n")[0].replace(/\s+/g, " ");
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line || "New chat";
}

const storedAt = (chat) => {
  for (let i = (chat?.messages?.length ?? 0) - 1; i >= 0; i--) {
    const m = chat.messages[i];
    if (m.role === "assistant" && m.turn?.status === "completed" && m.turn.stored && m.turn.responseId) return i;
  }
  return -1;
};

/** The response the next turn continues: the last one the server stored. */
export function lastResponseId(chat) {
  const i = storedAt(chat);
  return i < 0 ? null : chat.messages[i].turn.responseId;
}

const MAX_REPLAYED = 20;

/** The `POST /responses` body for a message: streamed, and stored, so the next turn continues
 *  it with `previous_response_id` (the agent keeps its tool results) and it lands in the
 *  person's LibreChat history. A server that answers `store: false` (some keep nothing) gets
 *  the exchanges since the last stored response again, as text: question, answer, in order. */
export function sendRequest(chat, text) {
  const at = storedAt(chat);
  const previous = at < 0 ? null : chat.messages[at].turn.responseId;
  const replay = [];
  let question = null;
  for (const m of chat.messages.slice(at + 1)) {
    if (m.role === "user") question = m.text;
    else if (m.role === "assistant") {
      const answer = m.turn?.status === "completed" ? turnText(m.turn) : "";
      if (question && answer) replay.push([question, answer]);
      question = null;
    }
  }
  const input = replay.length
    ? [...replay.slice(-MAX_REPLAYED).flatMap(([q, a]) => [
      { type: "message", role: "user", content: q },
      { type: "message", role: "assistant", content: a },
    ]), { type: "message", role: "user", content: text }]
    : text;
  return { model: chat.agent.id, input, stream: true, store: true, ...(previous ? { previous_response_id: previous } : {}) };
}

/** Whether a turn of this chat is still on its way. */
export const running = (chat) => (chat?.messages ?? []).some((m) => m.role === "assistant" && (m.turn?.status === "running" || m.turn?.status === "starting"));

export const sortChats = (list) => [...list].sort((a, b) => b.updated - a.updated);

/** `90_000` → `1m`, `7_200_000` → `2h`; older than a week: the date. */
export function ago(ms, now = Date.now()) {
  const d = Math.max(0, now - ms);
  const m = Math.floor(d / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}d`;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Enter in the composer: the text to send, or null. Shift+Enter keeps its new line. When
 *  the field put a new line in before telling us (multi-line fields do), it goes. `cursor`
 *  is where the caret is after it, in UTF-16 units. */
export function enterToSend(value, { secondary = false, shift = false } = {}, cursor = null) {
  if (shift && !secondary) return null;
  let text = String(value ?? "");
  if (cursor !== null && cursor > 0 && text[cursor - 1] === "\n") text = text.slice(0, cursor - 1) + text.slice(cursor);
  text = text.trim();
  return text || null;
}

// ── the layout's LibreChat block (as the Atelier mod's) ──────────────────────

/** The nodes from the layout's root down to the block showing `mod` (without props), or null. */
export function dockPath(root, mod) {
  const walk = (node, path) => {
    if (!node || typeof node !== "object") return null;
    const here = [...path, node];
    if (node.type === "block" && node.content?.mod === mod && !node.content?.props?.view) return here;
    for (const child of node.children ?? []) {
      const found = walk(child, here);
      if (found) return found;
    }
    return null;
  };
  return walk(root, []);
}

const activeChild = (stack) => stack.active ?? stack.children?.[0]?.id;

/** Whether nothing on the path is hidden and every stack on it shows the path's child. */
export function dockShown(path) {
  if (!path) return false;
  return path.every((node, i) => !node.hidden && (node.type !== "stack" || activeChild(node) === path[i + 1]?.id));
}

/** The commands that show the block (select it in its stacks, show what hides it), or,
 *  when it shows, hide the side column it sits in (the node right under a row). */
export function dockToggle(path) {
  if (!path) return [];
  if (dockShown(path)) {
    for (let i = path.length - 1; i > 0; i--) {
      if (path[i - 1].type === "row" && path[i].id) return [["layout.hide", { id: path[i].id }]];
    }
    return [];
  }
  const out = [];
  path.forEach((node, i) => {
    const child = path[i + 1];
    if (node.type === "stack" && child?.id && activeChild(node) !== child.id) out.push(["layout.select", { stack: node.id, child: child.id }]);
  });
  for (const node of path) if (node.hidden && node.id) out.push(["layout.show", { id: node.id }]);
  return out;
}

// ── the streaming request ──────────────────────────────────────────────────

/** A POSIX sh program that starts curl in the background and returns at once: Herdr's
 *  `fetch` gives the body only at the end, and `exec` waits at most 10 minutes. curl writes
 *  the stream to `<run>.sse`, the HTTP status to `<run>.http`, its errors to `<run>.err`,
 *  its pid to `<run>.pid`, and its exit code to `<run>.exit` when it ends. The request
 *  (`<run>.json`) and the header with the key (`<run>.h`) are read by curl at start and
 *  removed two seconds later. Arguments: the runs folder, the run id, the URL. */
export const RUN_SH = String.raw`set -eu
cd "$1"
nohup sh -c '
  curl -sS -N --connect-timeout 20 --max-time 1800 -H @"$1.h" -H "Content-Type: application/json" \
    -H "Accept: text/event-stream" --data-binary @"$1.json" -o "$1.sse" -w "%{http_code}" "$2" > "$1.http" 2> "$1.err" &
  pid=$!
  echo "$pid" > "$1.pid"
  ( sleep 2; rm -f "$1.h" "$1.json" ) &
  code=0
  wait "$pid" || code=$?
  echo "$code" > "$1.exit.tmp" && mv "$1.exit.tmp" "$1.exit"
' sh "$2" "$3" > /dev/null 2>&1 &
`;
