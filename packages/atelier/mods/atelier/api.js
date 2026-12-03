// The Atelier server's HTTP API, as the mod uses it. Every call sends the server's
// credential as a Bearer: the access token of a browser sign-in (renewed a minute before
// it expires, or once after a 401), or an `atl_` API key.

import * as auth from "./auth.js";
import { errorMessage, isOAuth, needsRefresh } from "./model.js";
import { credential, replaceCredential, setCredential } from "./store.js";
import { exec } from "herdr";

export class ApiError extends Error {
  /** `signIn`: signing in again would fix it (no credential, or one the server refused). */
  constructor(status, message, { signIn = false } = {}) {
    super(message);
    this.status = status;
    this.signIn = signIn;
  }
}

const signedOut = (message = "Signed out of this server. Sign in again.") => new ApiError(401, message, { signIn: true });

// One renewal at a time per server in this copy; other copies are caught by the store's
// compare-and-swap and by reading the file again.
const renewing = new Map();

/** Renews the stored sign-in. A refresh token another copy just used answers
 *  `invalid_grant`: that copy's tokens are then in the file. */
async function renew(name, stale) {
  const stored = await credential(name);
  if (isOAuth(stored) && stored.refresh !== stale.refresh) {
    if (!needsRefresh(stored)) return stored;
    stale = stored;
  }
  if (!isOAuth(stored)) throw signedOut();
  try {
    const next = await auth.refresh(stale);
    await replaceCredential(name, stale, next);
    return next;
  } catch (e) {
    if (!(e instanceof auth.OAuthError) || (e.code !== "invalid_grant" && e.code !== "invalid_client")) {
      throw new ApiError(e?.status ?? 0, `Couldn't renew the sign-in: ${e?.message ?? e}`);
    }
    for (let i = 0; i < 3; i++) {
      const now = await credential(name);
      if (isOAuth(now) && now.refresh !== stale.refresh) return now;
      await exec("sleep", ["1"]).catch(() => null);
    }
    const now = await credential(name);
    if (isOAuth(now) && now.refresh === stale.refresh) await setCredential(name, null);
    throw signedOut();
  }
}

/** The Bearer for a call. `server.credential` is a sign-in not saved yet (the dialog's). */
async function bearer(server, force = false) {
  const cred = server.credential ?? (await credential(server.name));
  if (!cred) throw signedOut("Not signed in to this server.");
  if (!isOAuth(cred)) return cred;
  if (!force && !needsRefresh(cred)) return cred.access;
  if (server.credential) throw signedOut();
  let job = renewing.get(server.name);
  if (!job) {
    job = renew(server.name, cred).finally(() => renewing.delete(server.name));
    renewing.set(server.name, job);
  }
  return (await job).access;
}

/** `server`: a saved server ({ name, url }), or { url, credential } before it is saved. */
async function call(server, method, path, body, retried = false) {
  const token = await bearer(server, retried);
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(`${server.url}${path}`, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  } catch (e) {
    throw new ApiError(0, `Can't reach ${server.url.replace(/^https?:\/\//, "")}: ${e?.message ?? e}`);
  }
  const text = await res.text();
  if (res.status === 401) {
    const cred = server.credential ?? (await credential(server.name));
    // An access token revoked alone (or expired early): the refresh token may still work.
    if (isOAuth(cred) && !server.credential && !retried) return call(server, method, path, body, true);
    throw signedOut(isOAuth(cred) || !cred ? undefined : "The server refused the API key. Sign in again.");
  }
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
/** Your SSH keys on the server: `[{ id, name, fingerprint, expiresAt? }]`. */
export const sshKeys = (server) => call(server, "GET", "/api/ssh-keys");
/** Adds a public key you hold the private half of (no expiry). */
export const addSshKey = (server, publicKey, name) => call(server, "POST", "/api/ssh-keys", { publicKey, name, type: "uploaded" });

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
