import test from "node:test";
import assert from "node:assert/strict";
import { blockedAddresses, mostUrgent } from "./urgency.js";

test("blockedAddresses lists terminals with a blocked sub-record only", () => {
  const got = blockedAddresses([
    { address: "a", records: { r1: { state: "working" }, r2: { state: "blocked" } } },
    { address: "b", records: { r1: { state: "idle" } } },
    { address: "c", records: {} },
    { address: "d" },
    { records: { r1: { state: "blocked" } } },
  ]);
  assert.deepEqual([...got], ["a"]);
  assert.equal(blockedAddresses(undefined).size, 0);
});

test("mostUrgent orders blocked > done > working > idle", () => {
  const a = (address, status) => ({ address, status });
  assert.equal(mostUrgent([]), "idle");
  assert.equal(mostUrgent([a("x", "idle")]), "idle");
  assert.equal(mostUrgent([a("x", "idle"), a("y", "working")]), "working");
  assert.equal(mostUrgent([a("x", "working"), a("y", "done")]), "done");
  assert.equal(mostUrgent([a("x", "done"), a("y", "blocked")]), "blocked");
});

test("mostUrgent keeps the unread rule and counts a blocked sub-record", () => {
  const a = (address, status) => ({ address, status });
  assert.equal(mostUrgent([a("x", "idle")], { x: true }), "done");
  assert.equal(mostUrgent([a("x", "working")], {}, new Set(["x"])), "blocked");
  assert.equal(mostUrgent([a("x", "idle")], { x: true }, new Set(["other"])), "done");
});
