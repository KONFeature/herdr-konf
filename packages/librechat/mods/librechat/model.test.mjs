import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agentList, agentPage, ago, apiBase, chatTitle, codeBlock, dockPath, dockShown, dockToggle, emptyTurn, enterToSend, errorMessage, fenced,
  finishTurn, foldEvents, hue, initials, lastResponseId, newChat, normalizeUrl, parseSse, randomId, RUN_SH, running,
  sendRequest, serverNameError, sortChats, storedTurn, suggestedName, toolLabel, turnActivity, turnText,
} from "./model.js";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
const response = (over = {}) => ({ id: "resp_1", object: "response", status: "in_progress", output: [], store: false, usage: null, ...over });

// A turn as LibreChat streams it: a tool call, its output, then the answer in two deltas.
const TOOL_TURN = [
  { type: "response.created", response: response() },
  { type: "response.in_progress", response: response() },
  { type: "response.output_item.added", output_index: 0, item: { type: "function_call", id: "fc_1", call_id: "call_1", name: "tracker_list_issues_mcp_tickets", arguments: "", status: "in_progress" } },
  { type: "response.function_call_arguments.delta", item_id: "fc_1", delta: "{\"intent\":\"Finding" },
  { type: "response.function_call_arguments.delta", item_id: "fc_1", delta: " the issue\",\"limit\":1}" },
  { type: "response.function_call_arguments.done", item_id: "fc_1", call_id: "call_1", arguments: "{\"intent\":\"Finding the issue\",\"limit\":1}" },
  { type: "response.output_item.done", output_index: 0, item: { type: "function_call", id: "fc_1", call_id: "call_1", name: "tracker_list_issues_mcp_tickets", arguments: "{\"intent\":\"Finding the issue\",\"limit\":1}", status: "completed" } },
  { type: "response.output_item.added", output_index: 1, item: { type: "function_call_output", id: "fco_1", call_id: "call_1", output: "{\"issues\":[{\"title\":\"Fix the login\"}]}", status: "completed" } },
  { type: "response.output_item.added", output_index: 2, item: { type: "message", id: "msg_1", role: "assistant", status: "in_progress", content: [] } },
  { type: "response.content_part.added", item_id: "msg_1", output_index: 2, content_index: 0, part: { type: "output_text", text: "" } },
  { type: "response.output_text.delta", item_id: "msg_1", output_index: 2, content_index: 0, delta: "Fix the" },
  { type: "response.output_text.delta", item_id: "msg_1", output_index: 2, content_index: 0, delta: " login" },
  { type: "response.output_text.done", item_id: "msg_1", output_index: 2, content_index: 0, text: "Fix the login" },
  { type: "response.output_item.done", output_index: 2, item: { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Fix the login" }] } },
  { type: "response.completed", response: response({ status: "completed", store: true, usage: { input_tokens: 120, output_tokens: 4 } }) },
];

test("normalizeUrl: adds https, drops the app's own paths and trailing slashes, refuses the rest", () => {
  assert.equal(normalizeUrl("chat.example.com"), "https://chat.example.com");
  assert.equal(normalizeUrl(" HTTPS://Chat.Example.com/ "), "https://chat.example.com");
  assert.equal(normalizeUrl("https://chat.example.com/c/new?agent_id=agent_1"), "https://chat.example.com");
  assert.equal(normalizeUrl("https://chat.example.com/api/agents/v1"), "https://chat.example.com");
  assert.equal(normalizeUrl("https://example.com/librechat/c/abc"), "https://example.com/librechat");
  assert.equal(normalizeUrl("https://example.com/chat"), "https://example.com/chat");
  assert.equal(normalizeUrl("http://localhost:3080/"), "http://localhost:3080");
  assert.equal(normalizeUrl(""), null);
  assert.equal(normalizeUrl("ftp://x.y"), null);
  assert.equal(normalizeUrl("not a url"), null);
});

test("apiBase, agentPage", () => {
  assert.equal(apiBase("https://chat.example.com"), "https://chat.example.com/api/agents/v1");
  assert.equal(agentPage("https://chat.example.com", "agent_a b"), "https://chat.example.com/c/new?agent_id=agent_a%20b");
});

test("suggestedName: the host's own label, -2 when taken", () => {
  assert.equal(suggestedName("https://librechat.staging.acme.dev"), "acme");
  assert.equal(suggestedName("https://chat.acme.io"), "acme");
  assert.equal(suggestedName("https://chat.acme.io", ["acme"]), "acme-2");
  assert.equal(suggestedName("http://localhost:3080"), "librechat");
  assert.equal(suggestedName("https://10.0.0.2"), "librechat");
});

test("serverNameError", () => {
  assert.equal(serverNameError("work"), null);
  assert.match(serverNameError(""), /short name/);
  assert.match(serverNameError("x".repeat(25)), /24/);
});

test("agentList: id, name, description, by name; junk skipped", () => {
  const list = agentList({ data: [
    { id: "agent_b", name: "Zed", description: " Does z " },
    { id: "agent_a", name: "Alpha" },
    { name: "no id" },
    { id: "agent_c" },
  ] });
  assert.deepEqual(list, [
    { id: "agent_c", name: "agent_c", description: "" },
    { id: "agent_a", name: "Alpha", description: "" },
    { id: "agent_b", name: "Zed", description: "Does z" },
  ]);
  assert.deepEqual(agentList(null), []);
});

test("initials, hue", () => {
  assert.equal(initials("Acme Data"), "AD");
  assert.equal(initials("helper"), "H");
  assert.equal(initials(""), "?");
  assert.equal(hue("Acme"), hue("Acme"));
  assert.ok(hue("Acme", 6) >= 0 && hue("Acme", 6) < 6);
});

test("errorMessage: one line per gate", () => {
  assert.match(errorMessage(401, '{"error":{"message":"Invalid API key","code":"invalid_api_key"}}'), /refused the API key/);
  assert.match(errorMessage(403, '{"error":{"message":"No remote access to agent"}}'), /remote access/);
  assert.match(errorMessage(403, '{"error":"Forbidden: Insufficient permissions"}'), /role may not use the Agents API \(Forbidden/);
  assert.match(errorMessage(404, '{"error":{"message":"Agent not found: agent_x","code":"model_not_found"}}'), /agent is gone/);
  assert.match(errorMessage(404, '{"error":{"type":"not_found","message":"Response not found.","code":"response_not_found"}}'), /no longer has this conversation/);
  assert.equal(errorMessage(500, '{"error":{"message":"Boom"}}'), "Boom (500)");
  assert.equal(errorMessage(502, "<html>bad gateway</html>"), "<html>bad gateway</html> (502)");
  assert.equal(errorMessage(503, ""), "The server answered 503");
});

test("parseSse: complete events only, from an offset, [DONE] and junk skipped", () => {
  const text = 'event: a\ndata: {"type":"a"}\n\ndata: [DONE]\n\ndata: nope\n\ndata: {"type":"b"}\r\n\r\ndata: {"type":"c"';
  const first = parseSse(text);
  assert.deepEqual(first.events.map((e) => e.type), ["a", "b"]);
  const more = parseSse(text + '}\n\n', first.next);
  assert.deepEqual(more.events.map((e) => e.type), ["c"]);
  assert.deepEqual(parseSse("", 0), { events: [], next: 0 });
});

test("foldEvents: a tool call, its output, then the answer", () => {
  const turn = foldEvents(parseSse(sse(TOOL_TURN)).events);
  assert.equal(turn.responseId, "resp_1");
  assert.equal(turn.status, "completed");
  assert.equal(turn.stored, true);
  assert.deepEqual(turn.usage, { input_tokens: 120, output_tokens: 4 });
  assert.equal(turn.items.length, 2);
  const [tool, text] = turn.items;
  assert.equal(tool.kind, "tool");
  assert.equal(tool.name, "tracker_list_issues_mcp_tickets");
  assert.equal(tool.args, "{\"intent\":\"Finding the issue\",\"limit\":1}");
  assert.equal(tool.output, "{\"issues\":[{\"title\":\"Fix the login\"}]}");
  assert.equal(tool.done, true);
  assert.deepEqual(text, { kind: "text", id: "msg_1", text: "Fix the login" });
  assert.equal(turnText(turn), "Fix the login");
});

test("foldEvents: event by event, the turn shows what happens", () => {
  const turn = emptyTurn();
  foldEvents(TOOL_TURN.slice(0, 4), turn);
  assert.equal(turnActivity(turn), "Using tracker list issues");
  assert.equal(turn.items[0].done, false);
  foldEvents(TOOL_TURN.slice(4, 8), turn);
  assert.equal(turn.items[0].done, true);
  assert.equal(turnActivity(turn), "Thinking");
  foldEvents(TOOL_TURN.slice(8, 11), turn);
  assert.equal(turnText(turn), "Fix the");
  assert.equal(turnActivity(turn), "Writing");
  assert.equal(turn.status, "running");
  foldEvents(TOOL_TURN.slice(11), turn);
  assert.equal(turnText(turn), "Fix the login");
  assert.equal(turn.status, "completed");
});

test("foldEvents: text before and after tools stays in order", () => {
  const turn = foldEvents([
    { type: "response.output_item.added", item: { type: "message", id: "m1", content: [] } },
    { type: "response.output_text.delta", item_id: "m1", delta: "Looking." },
    { type: "response.output_item.added", item: { type: "function_call", id: "f1", call_id: "c1", name: "search" } },
    { type: "response.output_item.added", item: { type: "function_call_output", id: "o1", call_id: "c1", output: "found" } },
    { type: "response.output_text.delta", item_id: "m2", delta: "Done." },
  ]);
  assert.deepEqual(turn.items.map((i) => i.kind), ["text", "tool", "text"]);
  assert.equal(turnText(turn), "Looking.\n\nDone.");
});

test("foldEvents: reasoning, attachments, failures", () => {
  const turn = foldEvents([
    { type: "response.reasoning.delta", item_id: "r1", delta: "Hmm" },
    { type: "librechat:attachment", attachment: { file_id: "f1", filename: "chart.png", url: "/api/files/f1" } },
    { type: "response.failed", response: response({ status: "failed", error: { code: "server_error", message: "Provider down" } }) },
  ]);
  assert.deepEqual(turn.items, [
    { kind: "reasoning", id: "r1", text: "Hmm" },
    { kind: "file", id: "f1", name: "chart.png", url: "/api/files/f1" },
  ]);
  assert.equal(turn.status, "failed");
  assert.equal(turn.error, "Provider down");
  const err = foldEvents([{ type: "error", error: { message: "Rate limited" } }]);
  assert.equal(err.status, "failed");
  assert.equal(err.error, "Rate limited");
  const inc = foldEvents([{ type: "response.incomplete", response: response({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }) }]);
  assert.equal(inc.status, "incomplete");
  assert.match(inc.error, /max_output_tokens/);
});

test("foldEvents: a final response without deltas still gives its output", () => {
  const turn = foldEvents([{ type: "response.completed", response: response({ status: "completed", store: true, output: [
    { type: "function_call", id: "f1", call_id: "c1", name: "search", arguments: "{}" },
    { type: "function_call_output", id: "o1", call_id: "c1", output: "x" },
    { type: "message", id: "m1", content: [{ type: "output_text", text: "Answer" }] },
  ] }) }]);
  assert.deepEqual(turn.items.map((i) => i.kind), ["tool", "text"]);
  assert.equal(turnText(turn), "Answer");
});

test("foldEvents: long tool output is clipped", () => {
  const turn = foldEvents([
    { type: "response.output_item.added", item: { type: "function_call", id: "f1", call_id: "c1", name: "dump" } },
    { type: "response.output_item.added", item: { type: "function_call_output", id: "o1", call_id: "c1", output: "x".repeat(10000) } },
  ]);
  assert.equal(turn.items[0].output.length, 4001);
  assert.equal(storedTurn(turn).items[0].output.length, 2001);
});

test("finishTurn: what an ended curl means", () => {
  const done = foldEvents(TOOL_TURN);
  assert.equal(finishTurn(done, { http: 200, exit: 0 }).status, "completed");
  assert.equal(finishTurn(emptyTurn(), { cancelled: true, exit: 143 }).status, "cancelled");
  const refused = finishTurn(emptyTurn(), { http: 401, exit: 0, body: '{"error":{"message":"Invalid API key"}}' });
  assert.equal(refused.status, "failed");
  assert.match(refused.error, /refused the API key/);
  assert.match(finishTurn(emptyTurn(), { http: 0, exit: 6, stderr: "curl: (6) Could not resolve host: chat.example.com\n" }).error, /broke: Could not resolve host: chat\.example\.com\.$/);
  assert.match(finishTurn(emptyTurn(), { http: 200, exit: 28 }).error, /30 minutes/);
  assert.match(finishTurn(emptyTurn(), { http: 200, exit: 0 }).error, /without an answer/);
});

test("toolLabel: MCP names read as words, with the call's intent", () => {
  assert.deepEqual(toolLabel({ name: "tracker_list_issues_mcp_tickets", args: '{"intent":"Finding it"}' }), { name: "tracker list issues", group: "tickets", intent: "Finding it" });
  assert.deepEqual(toolLabel({ name: "web_search", args: "{bad" }), { name: "web search", group: null, intent: null });
  assert.deepEqual(toolLabel({}), { name: "tool", group: null, intent: null });
});

test("codeBlock: JSON pretty and labelled, anything else as it is", () => {
  assert.equal(codeBlock('{"a":1}'), '```json\n{\n  "a": 1\n}\n```');
  assert.equal(codeBlock("#general: 3 threads"), "```\n#general: 3 threads\n```");
  assert.equal(codeBlock("42"), "```\n42\n```");
});

test("storedTurn: what goes on disk, and again after a reload", () => {
  const s = storedTurn(foldEvents(TOOL_TURN));
  assert.deepEqual(Object.keys(s).sort(), ["error", "items", "responseId", "status", "stored", "usage"]);
  assert.deepEqual(s.usage, { input: 120, output: 4 });
  assert.deepEqual(storedTurn(JSON.parse(JSON.stringify(s))), s);
});

test("fenced: a fence no backtick run inside closes", () => {
  assert.equal(fenced('{"a":1}', "json"), '```json\n{"a":1}\n```');
  assert.equal(fenced("has ``` inside"), "````\nhas ``` inside\n````");
  assert.equal(fenced(null), "```\n\n```");
});

test("chats: a new one, its title, what the next turn continues", () => {
  const chat = newChat({ server: "srv1", agent: { id: "agent_1", name: "Helper", description: "x" }, id: "c1", now: 5 });
  assert.deepEqual(chat, { id: "c1", server: "srv1", agent: { id: "agent_1", name: "Helper" }, title: "", created: 5, updated: 5, messages: [] });
  assert.deepEqual(sendRequest(chat, "hi"), { model: "agent_1", input: "hi", stream: true, store: true });
  chat.messages.push({ role: "user", text: "hi" }, { role: "assistant", turn: { status: "completed", stored: true, responseId: "resp_a" } });
  chat.messages.push({ role: "user", text: "again" }, { role: "assistant", turn: { status: "failed", stored: false, responseId: "resp_b" } });
  assert.equal(lastResponseId(chat), "resp_a");
  assert.equal(sendRequest(chat, "more").previous_response_id, "resp_a");
  chat.messages.push({ role: "assistant", turn: { status: "completed", stored: false, responseId: "resp_c" } });
  assert.equal(lastResponseId(chat), "resp_a");
  assert.equal(running(chat), false);
  chat.messages.push({ role: "assistant", turn: { status: "running" } });
  assert.equal(running(chat), true);
});

test("sendRequest: a server that stores nothing gets the earlier exchanges again", () => {
  const done = (text, stored = false, id = null) => ({ role: "assistant", turn: { status: "completed", stored, responseId: id, items: [{ kind: "text", id: "m", text }] } });
  const chat = newChat({ server: "s", agent: { id: "agent_1", name: "A" }, id: "c" });
  chat.messages.push({ role: "user", text: "q1" }, done("a1"));
  chat.messages.push({ role: "user", text: "q2" }, { role: "assistant", turn: { status: "failed", items: [] } });
  chat.messages.push({ role: "user", text: "q3" }, done("a3"));
  assert.deepEqual(sendRequest(chat, "q4"), {
    model: "agent_1",
    input: [
      { type: "message", role: "user", content: "q1" },
      { type: "message", role: "assistant", content: "a1" },
      { type: "message", role: "user", content: "q3" },
      { type: "message", role: "assistant", content: "a3" },
      { type: "message", role: "user", content: "q4" },
    ],
    stream: true,
    store: true,
  });
  // Stored from here on: continue it, and replay only what came after.
  chat.messages.push({ role: "user", text: "q4" }, done("a4", true, "resp_4"));
  assert.deepEqual(sendRequest(chat, "q5"), { model: "agent_1", input: "q5", stream: true, store: true, previous_response_id: "resp_4" });
  chat.messages.push({ role: "user", text: "q5" }, done("a5"));
  assert.deepEqual(sendRequest(chat, "q6").input.map((i) => i.content), ["q5", "a5", "q6"]);
  assert.equal(sendRequest(chat, "q6").previous_response_id, "resp_4");
});

test("chatTitle", () => {
  assert.equal(chatTitle("  What broke\nin prod?"), "What broke");
  assert.equal(chatTitle("x".repeat(80)).length, 60);
  assert.ok(chatTitle("x".repeat(80)).endsWith("…"));
  assert.equal(chatTitle(""), "New chat");
});

test("randomId, sortChats, ago", () => {
  assert.match(randomId(), /^[a-z0-9]{16}$/);
  assert.equal(randomId([0, 1, 35, 36]), "00010z10");
  assert.deepEqual(sortChats([{ id: "a", updated: 1 }, { id: "b", updated: 3 }]).map((c) => c.id), ["b", "a"]);
  const now = Date.UTC(2026, 0, 20);
  assert.equal(ago(now - 10000, now), "now");
  assert.equal(ago(now - 5 * 60000, now), "5m");
  assert.equal(ago(now - 3 * 3600000, now), "3h");
  assert.equal(ago(now - 2 * 86400000, now), "2d");
  assert.equal(ago(Date.UTC(2026, 0, 2), now), "2026-01-02");
});

test("enterToSend: Enter sends, Shift+Enter doesn't, the field's new line goes", () => {
  assert.equal(enterToSend("hello\n", {}, 6), "hello");
  assert.equal(enterToSend("hel\nlo", {}, 4), "hello");
  assert.equal(enterToSend("hello", {}, 5), "hello");
  assert.equal(enterToSend("line one\nline two", { secondary: true }), "line one\nline two");
  assert.equal(enterToSend("hello\n", { shift: true }, 6), null);
  assert.equal(enterToSend("  \n", {}, 3), null);
});

test("dock helpers: show the block, hide its column when it shows", () => {
  const layout = { id: "root", type: "row", children: [
    { id: "main", type: "block" },
    { id: "panel", type: "column", hidden: true, children: [
      { id: "panel-body", type: "stack", active: "files", children: [
        { id: "files", type: "block", content: { mod: "files" } },
        { id: "librechat", type: "block", content: { mod: "librechat" } },
      ] },
    ] },
  ] };
  const path = dockPath(layout, "librechat");
  assert.deepEqual(path.map((n) => n.id), ["root", "panel", "panel-body", "librechat"]);
  assert.equal(dockShown(path), false);
  assert.deepEqual(dockToggle(path), [["layout.select", { stack: "panel-body", child: "librechat" }], ["layout.show", { id: "panel" }]]);
  layout.children[1].hidden = false;
  layout.children[1].children[0].active = "librechat";
  assert.equal(dockShown(path), true);
  assert.deepEqual(dockToggle(path), [["layout.hide", { id: "panel" }]]);
  assert.equal(dockPath(layout, "nope"), null);
  assert.equal(dockPath({ type: "block", content: { mod: "librechat", props: { view: "server" } } }, "librechat"), null);
});

// ── RUN_SH against a local server ───────────────────────────────────────────

const SERVER_PY = String.raw`
import http.server, json, sys, time
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        auth = self.headers.get("Authorization")
        if auth != "Bearer sk-test":
            data = b'{"error":{"message":"Invalid API key","code":"invalid_api_key"}}'
            self.send_response(401); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data); return
        self.send_response(200); self.send_header("Content-Type", "text/event-stream"); self.end_headers()
        if body.get("input") == "slow":
            for i in range(100):
                self.wfile.write(b'data: {"type":"response.output_text.delta","item_id":"m","delta":"."}\n\n'); self.wfile.flush(); time.sleep(0.1)
            return
        for e in sys.argv[2:]:
            self.wfile.write(("data: " + e + "\n\n").encode()); self.wfile.flush(); time.sleep(0.05)
        self.wfile.write(b"data: [DONE]\n\n")
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
open(sys.argv[1], "w").write(str(srv.server_address[1]))
srv.serve_forever()
`;

const hasTools = spawnSync("sh", ["-c", "command -v python3 && command -v curl"]).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(check, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (check()) return true;
  return false;
}

test("RUN_SH streams a turn into files, returns at once, and cleans the secrets up", { skip: !hasTools && "needs python3 and curl" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "librechat-run-"));
  const portFile = join(dir, "port");
  const events = TOOL_TURN.map((e) => JSON.stringify(e));
  const server = spawn("python3", ["-c", SERVER_PY, portFile, ...events], { stdio: "ignore" });
  try {
    assert.ok(await waitFor(() => existsSync(portFile) && readFileSync(portFile, "utf8")));
    const url = `http://127.0.0.1:${readFileSync(portFile, "utf8")}/api/agents/v1/responses`;
    const start = (run, key, input) => {
      writeFileSync(join(dir, `${run}.json`), JSON.stringify({ model: "agent_1", input, stream: true, store: true }));
      writeFileSync(join(dir, `${run}.h`), `Authorization: Bearer ${key}\n`);
      const t0 = Date.now();
      const r = spawnSync("sh", ["-c", RUN_SH, "sh", dir, run, url]);
      assert.equal(r.status, 0, String(r.stderr));
      assert.ok(Date.now() - t0 < 1500, "returns before the stream ends");
    };

    start("ok", "sk-test", "hi");
    assert.ok(await waitFor(() => existsSync(join(dir, "ok.exit"))));
    assert.equal(readFileSync(join(dir, "ok.exit"), "utf8").trim(), "0");
    assert.equal(readFileSync(join(dir, "ok.http"), "utf8").trim(), "200");
    const turn = foldEvents(parseSse(readFileSync(join(dir, "ok.sse"), "utf8")).events);
    assert.equal(turn.status, "completed");
    assert.equal(turnText(turn), "Fix the login");
    assert.ok(await waitFor(() => !existsSync(join(dir, "ok.h")) && !existsSync(join(dir, "ok.json"))), "the key and the request are removed");

    start("bad", "sk-wrong", "hi");
    assert.ok(await waitFor(() => existsSync(join(dir, "bad.exit"))));
    assert.equal(readFileSync(join(dir, "bad.http"), "utf8").trim(), "401");
    const failed = finishTurn(foldEvents(parseSse(readFileSync(join(dir, "bad.sse"), "utf8")).events), {
      http: 401, exit: 0, body: readFileSync(join(dir, "bad.sse"), "utf8"),
    });
    assert.match(failed.error, /refused the API key/);

    start("slow", "sk-test", "slow");
    assert.ok(await waitFor(() => existsSync(join(dir, "slow.pid")) && existsSync(join(dir, "slow.sse"))));
    process.kill(Number(readFileSync(join(dir, "slow.pid"), "utf8")), "SIGTERM");
    assert.ok(await waitFor(() => existsSync(join(dir, "slow.exit"))));
    assert.notEqual(readFileSync(join(dir, "slow.exit"), "utf8").trim(), "0");
  } finally {
    server.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});
