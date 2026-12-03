// The Atelier server's HTTP API, as the mod uses it. Every call sends the server's
// token as a Bearer (an `atl_` API key for now; OAuth tokens later go the same way).

import { errorMessage } from "./model.js";
import { token } from "./store.js";

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** `server`: a saved server ({ name, url }), or { url, token } before it is saved. */
async function call(server, method, path, body) {
  const bearer = server.token ?? (await token(server.name));
  if (!bearer) throw new ApiError(0, "No token saved for this server");
  const headers = { Authorization: `Bearer ${bearer}`, Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(`${server.url}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  } catch (e) {
    throw new ApiError(0, `Can't reach ${server.url.replace(/^https?:\/\//, "")}: ${e?.message ?? e}`);
  }
  const text = await res.text();
  if (!res.ok) throw new ApiError(res.status, errorMessage(res.status, text));
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const id = encodeURIComponent;

/** `{ available, host, port, hostKeys, alias? }`: the ssh gateway, and the token works. */
export const connection = (server) => call(server, "GET", "/api/ssh-keys/connection");

export const sandboxes = (server, { mine = true } = {}) =>
  call(server, "GET", `/v1/sandboxes${mine ? "?owner=me" : ""}`);
export const sandbox = (server, sandboxId) => call(server, "GET", `/v1/sandboxes/${id(sandboxId)}`);
export const pause = (server, sandboxId) => call(server, "POST", `/v1/sandboxes/${id(sandboxId)}/pause`);
/** Awaited by the server: answers once the sandbox runs again. */
export const resume = (server, sandboxId) => call(server, "POST", `/v1/sandboxes/${id(sandboxId)}/resume`, {});
export const destroy = (server, sandboxId) => call(server, "DELETE", `/v1/sandboxes/${id(sandboxId)}`);
/** 202 with the `sandbox-create` job; `metadata.sandboxId` names the sandbox at once. */
export const create = (server, request) => call(server, "POST", "/v1/sandboxes", request);
/** `{ status, log }`: queued | running | succeeded | failed | canceled, and its output so far. */
export const jobLogs = (server, jobId) => call(server, "GET", `/v1/jobs/${id(jobId)}/logs`);
export const job = (server, jobId) => call(server, "GET", `/v1/jobs/${id(jobId)}`);

/** `{ connected, repos: [{ fullName, name, cloneUrl, defaultBranch, archived, pushedAt }] }`. */
export const repos = (server) => call(server, "GET", "/api/github/repos");
/** `{ branches, defaultBranch, suggestedBuild }` of one repo (the caller's GitHub token). */
export const inspect = (server, owner, name) => call(server, "GET", `/api/github/repos/${id(owner)}/${id(name)}`);
export const organizations = (server) => call(server, "GET", "/api/organizations");

/** The server's `sandbox.defaultImage`, or null when the config isn't readable. */
export async function defaultImage(server) {
  try {
    const entries = await call(server, "GET", "/api/config");
    const value = Array.isArray(entries) ? entries.find((e) => e.key === "sandbox.defaultImage")?.value : null;
    return typeof value === "string" && value.trim() ? value : null;
  } catch {
    return null;
  }
}
