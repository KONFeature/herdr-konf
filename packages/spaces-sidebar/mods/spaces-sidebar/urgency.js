// konf: a space's badge color. Pure (no "herdr" import), so `node --test` runs it.
//
// An agent's own status is not the whole story: a sub-record on its terminal (OSC 7501 `records`,
// as `terminals()` lists them: { id: { state, ... } }) can be blocked while the agent says working.
// That needs the person too, so the agent counts as blocked.

const ORDER = ["blocked", "done", "working"];

// Addresses of the terminals with at least one blocked sub-record.
export function blockedAddresses(terminals) {
  const out = new Set();
  for (const t of terminals ?? []) {
    if (t?.address && Object.values(t.records ?? {}).some((r) => r?.state === "blocked")) out.add(t.address);
  }
  return out;
}

// The most urgent status of `agents`: blocked > done > working, else "idle". An idle agent marked
// unread (`unread[address]`) counts as done; one in `blocked` (addresses) counts as blocked.
export function mostUrgent(agents, unread = {}, blocked = new Set()) {
  const seen = (a) => (blocked.has(a.address) ? "blocked" : a.status === "idle" && unread[a.address] ? "done" : a.status);
  return ORDER.find((st) => agents.some((a) => seen(a) === st)) ?? "idle";
}
