// konf: pinned spaces. A pinned space that closes keeps its row (dimmed) and its place in the
// folders; a click on that row makes the space again: a shell in its project folder, its name if it
// was given one, its avatar color. Kept in shared "space.pins":
//
//   { spaceId: { name, named, folder, machine, color } }
//
// The sidebar keeps each open pinned space's record up to date (main.js, arrange), so a record made
// from the menu can start empty. A reopen asked for from the menu goes through shared REOPEN, which
// the sidebar takes (the menu popup closes before any work it would start could finish).

import { shared, setShared } from "herdr";

export const KEY = "space.pins";
export const REOPEN = "spaces-sidebar.reopen";
const FIELDS = ["name", "named", "folder", "machine", "color"];

export function all() {
  const v = shared(KEY);
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

export const pinned = (id) => Boolean(all()[id]);

// The same record, whatever order the store keeps an object's keys in.
export const same = (a, b) => FIELDS.every((k) => (a?.[k] ?? null) === (b?.[k] ?? null));

// Writes only a real change: every write redraws every mod.
export function save(next) {
  const now = all();
  const ids = new Set([...Object.keys(now), ...Object.keys(next)]);
  if ([...ids].every((id) => id in now && id in next && same(now[id], next[id]))) return false;
  setShared(KEY, next);
  return true;
}

export function pin(id) {
  if (!pinned(id)) save({ ...all(), [id]: {} });
}

export function unpin(id) {
  const next = { ...all() };
  delete next[id];
  save(next);
}

// The space made again under a new id takes the record over.
export function move(from, to) {
  const now = all();
  if (!now[from]) return;
  const next = { ...now, [to]: now[from] };
  delete next[from];
  save(next);
}
