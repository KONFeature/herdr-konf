import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildRecord,
  childrenFromFinal,
  childrenFromUpdate,
  encodeClear,
  encodeRecord,
  encodeText,
  isBackgroundDetails,
  isReportingEnvironment,
  mapChildStatus,
  recordId,
  recordMessage,
} from "./program-status.ts";

const b64 = (text: string) => Buffer.from(text, "utf-8").toString("base64");

test("recordId keeps 12 alphanumerics of the run id and the index", () => {
  assert.equal(recordId("a1b2c3d4-e5f6-7788-9900-aabbccddeeff", 0), "subagents-fg/a1b2c3d4e5f6.0");
  assert.equal(recordId("run", 12), "subagents-fg/run.12");
});

test("recordId segment never exceeds 32 chars and rejects unusable input", () => {
  const id = recordId("x".repeat(40), 999_999)!;
  assert.ok(id.slice("subagents-fg/".length).length <= 32);
  assert.equal(recordId("---", 0), undefined);
  assert.equal(recordId(undefined, 0), undefined);
  assert.equal(recordId("abc", -1), undefined);
  assert.equal(recordId("abc", 1.5), undefined);
  assert.equal(recordId("abc", 1_000_000), undefined);
});

test("recordId only uses '.' as the run/index separator", () => {
  const segment = recordId("a.b_c d", 3)!.split("/")[1]!;
  assert.equal(segment, "abcd.3");
  assert.equal(segment.split(".").length, 2);
});

test("mapChildStatus", () => {
  assert.equal(mapChildStatus("pending"), "working");
  assert.equal(mapChildStatus("running"), "working");
  assert.equal(mapChildStatus("completed"), "done");
  assert.equal(mapChildStatus("failed"), "error");
  assert.equal(mapChildStatus("detached"), "idle");
});

test("recordMessage per state", () => {
  assert.equal(recordMessage("working", "bash"), "Running bash");
  assert.equal(recordMessage("working"), "Running");
  assert.equal(recordMessage("done"), "Finished");
  assert.equal(recordMessage("error"), "Failed");
  assert.equal(recordMessage("idle"), "Detached");
});

test("encodeRecord produces the OSC 7501 sequence with base64 title and msg", () => {
  const record = buildRecord("subagents-fg/abc.0", { index: 0, agent: "scout", state: "working", currentTool: "read" });
  assert.equal(
    encodeRecord(record),
    `\x1b]7501;state=working:id=subagents-fg/abc.0:app=pi-subagents:title=${b64("scout")}:msg=${b64("Running read")}\x1b\\`,
  );
  assert.equal(encodeClear("subagents-fg/abc.0"), "\x1b]7501;state=clear:id=subagents-fg/abc.0\x1b\\");
});

test("encodeText strips control characters and truncates on a character boundary", () => {
  assert.equal(encodeText("a\x1b]b\x07\nc", 100), b64("a ]b c"));
  const cut = Buffer.from(encodeText("é".repeat(10), 5), "base64").toString("utf-8");
  assert.equal(cut, "éé");
});

test("childrenFromUpdate uses progress rows and never exposes the task", () => {
  const children = childrenFromUpdate({
    runId: "r",
    results: [{ index: 0, agent: "scout", exitCode: 0, task: "secret" }],
    progress: [
      { index: 0, agent: "scout", status: "running", currentTool: "bash", task: "secret" },
      { index: 1, agent: "worker", status: "pending", currentTool: "ignored-when-not-working" },
      { index: 2, agent: "x", status: "completed", currentTool: "bash" },
    ],
  } as never);
  assert.deepEqual(children, [
    { index: 0, agent: "scout", state: "working", currentTool: "bash" },
    { index: 1, agent: "worker", state: "working", currentTool: "ignored-when-not-working" },
    { index: 2, agent: "x", state: "done" },
  ]);
  assert.ok(!JSON.stringify(children).includes("secret"));
});

test("childrenFromFinal: error or non-zero exit code => error, otherwise done", () => {
  const children = childrenFromFinal(
    {
      progress: [
        { index: 0, agent: "a", status: "running" },
        { index: 1, agent: "b", status: "running" },
        { index: 2, agent: "c", status: "running" },
      ],
      results: [
        { index: 0, agent: "a", exitCode: 0 },
        { index: 1, agent: "b", exitCode: 2 },
        { index: 2, agent: "c", exitCode: 0, error: "boom" },
      ],
    },
    false,
  );
  assert.deepEqual(
    children.map((c) => c.state),
    ["done", "error", "error"],
  );
});

test("childrenFromFinal settles unfinished children from the call outcome", () => {
  const details = { progress: [{ index: 0, agent: "a", status: "running" }] };
  assert.equal(childrenFromFinal(details, false)[0]!.state, "done");
  assert.equal(childrenFromFinal(details, true)[0]!.state, "error");
});

test("childrenFromFinal maps detached results to idle", () => {
  assert.equal(childrenFromFinal({ results: [{ index: 0, agent: "a", exitCode: 0, detached: true }] }, false)[0]!.state, "idle");
});

test("isBackgroundDetails", () => {
  assert.equal(isBackgroundDetails({ background: true }), true);
  assert.equal(isBackgroundDetails({ asyncId: "abc" }), true);
  assert.equal(isBackgroundDetails({ runId: "abc" }), false);
});

test("isReportingEnvironment gates like pi-subagents", () => {
  const base = { hasUI: true, mode: "tui", isTTY: true, env: { TERM: "xterm" } };
  assert.equal(isReportingEnvironment(base), true);
  assert.equal(isReportingEnvironment({ ...base, hasUI: false }), false);
  assert.equal(isReportingEnvironment({ ...base, mode: "rpc" }), false);
  assert.equal(isReportingEnvironment({ ...base, isTTY: false }), false);
  assert.equal(isReportingEnvironment({ ...base, env: { TERM: "dumb" } }), false);
  assert.equal(isReportingEnvironment({ ...base, env: { PI_PROGRAM_STATUS: "0" } }), false);
});
