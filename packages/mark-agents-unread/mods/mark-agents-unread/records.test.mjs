import { test } from "node:test";
import assert from "node:assert/strict";
import { DONE_MS, ERROR_MS, entries, forest, key, rank, rollup, stamp, status, visible } from "./records.js";

const rec = (state, extra = {}) => ({ state, app: "pi-subagents", ...extra });

test("entries: title, fallback to the last id segment, msg, status", () => {
  const list = entries("t1", {
    "subagents/abc": rec("working", { title: " worker ", msg: "Running bash" }),
    "subagents-fg/run9.2": rec("done"),
    "x": rec("weird"),
  });
  assert.deepEqual(list.map((e) => [e.key, e.title, e.msg, e.status]), [
    ["t1#subagents/abc", "worker", "Running bash", "working"],
    ["t1#subagents-fg/run9.2", "run9.2", "", "done"],
    ["t1#x", "x", "", "idle"],
  ]);
});

test("entries: tolerates missing or malformed records", () => {
  assert.deepEqual(entries("t1", undefined), []);
  assert.deepEqual(entries("t1", null), []);
  assert.deepEqual(entries("t1", { a: null, b: "x" }), []);
});

test("status: unknown states read as idle", () => {
  assert.equal(status("error"), "error");
  assert.equal(status(undefined), "idle");
});

test("stamp: first sight of a finished record is stamped, working ones are not", () => {
  const live = entries("t1", { a: rec("working"), b: rec("done"), c: rec("error") });
  const seen = stamp({}, live, 1000);
  assert.deepEqual(seen, { [key("t1", "b")]: 1000, [key("t1", "c")]: 1000 });
  assert.equal(stamp(seen, live, 2000), seen, "unchanged: same object");
});

test("stamp: a record that works again loses its stamp; a vanished one is pruned", () => {
  const seen = { "t1#a": 5, "t1#gone": 5 };
  const next = stamp(seen, entries("t1", { a: rec("working") }), 10);
  assert.deepEqual(next, {});
});

test("visible: working and blocked always", () => {
  for (const s of ["working", "blocked"]) assert.ok(visible({ key: "k", status: s }, { k: 0 }, 1e12));
});

test("visible: done and idle for 5 minutes, error for 15", () => {
  const seen = { k: 1000 };
  for (const s of ["done", "idle"]) {
    assert.ok(visible({ key: "k", status: s }, seen, 1000 + DONE_MS - 1));
    assert.ok(!visible({ key: "k", status: s }, seen, 1000 + DONE_MS));
  }
  assert.ok(visible({ key: "k", status: "error" }, seen, 1000 + ERROR_MS - 1));
  assert.ok(!visible({ key: "k", status: "error" }, seen, 1000 + ERROR_MS));
});

test("visible: a finished record not stamped yet shows", () => {
  assert.ok(visible({ key: "k", status: "done" }, {}, 5));
});

const shape = (nodes) => nodes.map((n) => [n.r.id, shape(n.kids)]);

test("forest: children of a workflow record nest under it", () => {
  const list = entries("t1", {
    "subagents/w": rec("working"),
    "subagents/w.task-1": rec("working"),
    "subagents/w.task-2": rec("done"),
    "subagents/other": rec("working"),
  });
  assert.deepEqual(shape(forest(list, {}, 0)), [
    ["subagents/w", [["subagents/w.task-1", []], ["subagents/w.task-2", []]]],
    ["subagents/other", []],
  ]);
});

test("forest: nests deeper levels; a missing parent leaves the child at the top", () => {
  const list = entries("t1", { "a": rec("working"), "a.b": rec("working"), "a.b.c": rec("working"), "z.q": rec("working") });
  assert.deepEqual(shape(forest(list, {}, 0)), [["a", [["a.b", [["a.b.c", []]]]]], ["z.q", []]]);
});

test("forest: a hidden parent hands its visible child to the nearest visible ancestor", () => {
  const list = entries("t1", { "a": rec("working"), "a.b": rec("done"), "a.b.c": rec("working") });
  const seen = { [key("t1", "a.b")]: 0 };
  assert.deepEqual(shape(forest(list, seen, DONE_MS)), [["a", [["a.b.c", []]]]]);
  const alone = entries("t1", { "a": rec("done"), "a.b": rec("working") });
  assert.deepEqual(shape(forest(alone, { [key("t1", "a")]: 0 }, DONE_MS)), [["a.b", []]]);
});

test("rank and rollup: only blocked and working pull the agent", () => {
  assert.deepEqual(["blocked", "working", "done", "error", "idle"].map(rank), [4, 2, 0, 0, 0]);
  assert.deepEqual(["blocked", "working", "done", "error", "idle"].map(rollup), ["blocked", "working", "idle", "idle", "idle"]);
});
