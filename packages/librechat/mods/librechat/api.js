// The calls that don't stream: the agents a key can reach. Answers come whole, so Herdr's
// `fetch` does; a chat turn streams through curl instead (stream.js).

import { agentList, apiBase, errorMessage } from "./model.js";
import { key as storedKey } from "./store.js";

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** The agents the key can call: `[{ id, name, description }]`. `typed` is a key not saved
 *  yet (the dialog's); else the server's stored one. */
export async function agents(server, typed = null) {
  const token = typed ?? (await storedKey(server.id));
  if (!token) throw new ApiError(401, "No API key for this server yet.");
  let res;
  try {
    res = await fetch(`${apiBase(server.url)}/models`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  } catch (e) {
    throw new ApiError(0, `Can't reach ${server.url.replace(/^https?:\/\//, "")}: ${e?.message ?? e}`);
  }
  const text = await res.text();
  if (!res.ok) throw new ApiError(res.status, errorMessage(res.status, text));
  try {
    return agentList(JSON.parse(text));
  } catch {
    throw new ApiError(res.status, "The server's answer isn't the Agents API's. Is this a LibreChat address?");
  }
}
