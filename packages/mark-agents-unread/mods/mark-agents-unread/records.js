// OSC 7501 records of a terminal (`terminals()[i].records`, e.g. pi-subagents runs): which ones
// the list shows as sub-rows, what status each one reads as, and how much it counts toward its
// agent's urgency. Pure: no herdr imports, so `node --test` runs it.

// How long after the mod first saw a record finished it stays listed.
export const DONE_MS = 5 * 60000;
export const ERROR_MS = 15 * 60000;

const STATES = new Set(["working", "blocked", "error", "done", "idle"]);

export const key = (address, id) => `${address}#${id}`;

// A record's display status; a word we don't know reads as idle.
export const status = (state) => (STATES.has(state) ? state : "idle");

const finished = (s) => s === "done" || s === "idle" || s === "error";

// The records of one terminal, as rows: { key, address, id, title, msg, status }.
export function entries(address, records) {
  if (!records || typeof records !== "object") return [];
  return Object.entries(records).flatMap(([id, r]) => {
    if (!r || typeof r !== "object") return [];
    const title = typeof r.title === "string" ? r.title.trim() : "";
    const msg = typeof r.msg === "string" ? r.msg.trim() : "";
    return [{ key: key(address, id), address, id, title: title || id.split("/").at(-1) || id, msg, status: status(r.state) }];
  });
}

// `seen` maps a record's key to when the mod first saw it finished (ms). Returns the map to keep:
// `seen` itself when nothing changed. A record that works again loses its stamp; one that is gone
// (not in `live`, every entry of every terminal) is pruned.
export function stamp(seen, live, now) {
  let next = null;
  const set = (k, v) => { next ??= { ...seen }; if (v === undefined) delete next[k]; else next[k] = v; };
  const keys = new Set();
  for (const e of live) {
    keys.add(e.key);
    if (!finished(e.status)) { if (e.key in seen) set(e.key); }
    else if (typeof seen[e.key] !== "number") set(e.key, now);
  }
  for (const k of Object.keys(seen)) if (!keys.has(k)) set(k);
  return next ?? seen;
}

// Working and blocked always; the finished ones until their time is up.
export function visible(entry, seen, now) {
  if (!finished(entry.status)) return true;
  const at = seen[entry.key];
  if (typeof at !== "number") return true;
  return now - at < (entry.status === "error" ? ERROR_MS : DONE_MS);
}

// The visible entries of one terminal as a forest of { r, kids }. A record whose id is
// `<other id>.<suffix>` (the other on the same terminal) hangs under it; if that one is hidden,
// under the nearest visible ancestor, else at the top.
export function forest(list, seen, now) {
  const byId = new Map(list.map((e) => [e.id, e]));
  const shown = new Set(list.filter((e) => visible(e, seen, now)).map((e) => e.id));
  const nodes = new Map([...shown].map((id) => [id, { r: byId.get(id), kids: [] }]));
  const top = [];
  for (const e of list) {
    if (!shown.has(e.id)) continue;
    let up = e.id;
    let parent = null;
    while (!parent && up.includes(".")) {
      up = up.slice(0, up.lastIndexOf("."));
      parent = nodes.get(up) ?? null;
    }
    (parent ? parent.kids : top).push(nodes.get(e.id));
  }
  return top;
}

// Urgency rank, on the list's scale (blocked 4, working 2): only a blocked or working record
// pulls its agent up. A finished one, an error too, does not.
export const rank = (s) => (s === "blocked" ? 4 : s === "working" ? 2 : 0);

// The status a record counts as next to an agent's other sub-rows (fold count color).
export const rollup = (s) => (s === "blocked" || s === "working" ? s : "idle");
