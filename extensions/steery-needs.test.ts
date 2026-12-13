import assert from "node:assert/strict";
import { test } from "node:test";
import { NEEDS_STALE_MS, needsFile, needsLabel } from "./steery-needs.ts";

test("needsFile: under Herdr's app home, or the default one", () => {
  assert.equal(needsFile({}, "/home/dev"), "/home/dev/.config/herdr-app/data/steery/needs.json");
  assert.equal(needsFile({ HERDR_APP_HOME: "/tmp/herdr-b" }, "/home/dev"), "/tmp/herdr-b/data/steery/needs.json");
});

test("needsLabel: pi blocks while the panel's fresh list names its session", () => {
  const now = 1_000_000;
  const list = (at: number) => JSON.stringify({ at, sessions: { "ext-1": "Deploy now?", "ext-2": " " } });
  assert.equal(needsLabel(list(now - 1000), "ext-1", now), "Steery: Deploy now?");
  assert.equal(needsLabel(list(now - 1000), "ext-9", now), null);
  assert.equal(needsLabel(list(now - 1000), "ext-2", now), null);
  assert.equal(needsLabel(list(now - NEEDS_STALE_MS - 1), "ext-1", now), null);
  assert.equal(needsLabel(list(now), undefined, now), null);
  assert.equal(needsLabel("{not json", "ext-1", now), null);
  assert.equal(needsLabel(null, "ext-1", now), null);
});
