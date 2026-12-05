import assert from "node:assert/strict";
import { test } from "node:test";
import { COORDINATOR_KEY, ShellWatch, overlayDriverOf, readOverlayState } from "./shell-focus.ts";

const OPEN_FOCUSED = { open: true, focused: true };
const OPEN_UNFOCUSED = { open: true, focused: false };
const CLOSED = { open: false, focused: false };

test("overlayDriverOf: interactive launches and attaches are the user's", () => {
  assert.equal(overlayDriverOf({ command: "htop" }), "user");
  assert.equal(overlayDriverOf({ command: "htop", mode: "interactive" }), "user");
  assert.equal(overlayDriverOf({ spawn: { agent: "pi" } }), "user");
  assert.equal(overlayDriverOf({ attach: "calm-reef" }), "user");
});

test("overlayDriverOf: hands-free and dispatch overlays are the agent's", () => {
  assert.equal(overlayDriverOf({ command: "npm test", mode: "hands-free" }), "agent");
  assert.equal(overlayDriverOf({ command: "npm test", mode: "dispatch" }), "agent");
  assert.equal(overlayDriverOf({ attach: "calm-reef", mode: "hands-free" }), "agent");
});

test("overlayDriverOf: calls that open no overlay", () => {
  assert.equal(overlayDriverOf({ command: "npm test", mode: "dispatch", background: true }), undefined);
  assert.equal(overlayDriverOf({ command: "tail -f log", mode: "monitor" }), undefined);
  assert.equal(overlayDriverOf({ sessionId: "calm-reef", input: "y", submit: true }), undefined);
  assert.equal(overlayDriverOf({ listBackground: true }), undefined);
  assert.equal(overlayDriverOf(undefined), undefined);
  assert.equal(overlayDriverOf("htop"), undefined);
});

test("readOverlayState reads the coordinator and stays closed without it", () => {
  assert.deepEqual(readOverlayState({}), CLOSED);
  assert.deepEqual(readOverlayState({ [COORDINATOR_KEY]: {} }), CLOSED);
  const coordinator = (open: boolean, focused: boolean) => ({
    [COORDINATOR_KEY]: { isOverlayOpen: () => open, isOverlayFocused: () => focused },
  });
  assert.deepEqual(readOverlayState(coordinator(true, true)), OPEN_FOCUSED);
  assert.deepEqual(readOverlayState(coordinator(true, false)), OPEN_UNFOCUSED);
  assert.deepEqual(readOverlayState(coordinator(false, true)), CLOSED);
  const throwing = { [COORDINATOR_KEY]: { isOverlayOpen: () => { throw new Error("gone"); } } };
  assert.deepEqual(readOverlayState(throwing), CLOSED);
});

test("an interactive overlay blocks only while focused and open", () => {
  const watch = new ShellWatch();
  watch.callStarted("t1", { command: "htop" });
  assert.equal(watch.update(OPEN_FOCUSED), true);
  watch.callEnded("t1");
  assert.equal(watch.update(OPEN_FOCUSED), true);
  assert.equal(watch.update(OPEN_UNFOCUSED), false);
  assert.equal(watch.update(OPEN_FOCUSED), true);
  assert.equal(watch.update(CLOSED), false);
});

test("an agent-driven overlay blocks only after the user takes over", () => {
  const watch = new ShellWatch();
  watch.callStarted("t1", { command: "npm test", mode: "hands-free" });
  assert.equal(watch.update(OPEN_FOCUSED), false);
  watch.callEnded("t1");
  watch.controlChanged("running");
  assert.equal(watch.update(OPEN_FOCUSED), false);
  watch.controlChanged("user-takeover");
  assert.equal(watch.update(OPEN_FOCUSED), true);
  watch.controlChanged("agent-resumed");
  assert.equal(watch.update(OPEN_FOCUSED), false);
});

test("an overlay opened without a call (/spawn, the shortcut) is the user's", () => {
  const watch = new ShellWatch();
  assert.equal(watch.update(OPEN_FOCUSED), true);
});

test("each overlay takes the driver of the call that opened it", () => {
  const watch = new ShellWatch();
  watch.callStarted("t1", { command: "npm test", mode: "dispatch" });
  assert.equal(watch.update(OPEN_FOCUSED), false);
  watch.callEnded("t1");
  assert.equal(watch.update(CLOSED), false);
  watch.callStarted("t2", { command: "htop" });
  assert.equal(watch.update(OPEN_FOCUSED), true);
});

test("a call that opened nothing does not leak into a later overlay", () => {
  const watch = new ShellWatch();
  watch.callStarted("t1", { command: "npm test", mode: "hands-free" });
  assert.equal(watch.update(CLOSED), false); // e.g. rejected: an overlay was already open
  watch.callEnded("t1");
  assert.equal(watch.update(OPEN_FOCUSED), true);
});
