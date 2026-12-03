// Signing in to an Atelier server with the browser: OAuth 2.1, authorization code with
// PKCE (S256) and a loopback redirect (RFC 8252). The mod registers itself on the server
// (`POST /oauth/register`, a public client named Herdr) at each sign-in, opens the
// consent page, and catches the redirect with a one-shot listener on 127.0.0.1 run
// through python3 (a mod can't listen itself). Access tokens last an hour; they are
// renewed with the refresh token, which the server rotates at each use.

import { createHash, randomBytes } from "crypto";
import * as fs from "fs/promises";
import { exec } from "herdr";
import { authorizeUrl, base64url, callbackResult, LISTENER_PY, oauthEndpoints, oauthError, registrationBody, REDIRECT_PATH, tokenRecord } from "./model.js";
import { dataDir } from "./store.js";

const LISTEN_SECONDS = 300;
const random = (bytes) => base64url(randomBytes(bytes).toString("base64"));

export class OAuthError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) return null;
  try {
    return JSON.parse(await res.text());
  } catch {
    return null; // a console answering its own page for an unknown path
  }
}

/** POSTs a form (`json` false) or a JSON body to an OAuth endpoint; throws OAuthError. */
async function post(url, params, json = false) {
  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": json ? "application/json" : "application/x-www-form-urlencoded" },
      body: json ? JSON.stringify(params) : new URLSearchParams(params).toString(),
    });
  } catch (e) {
    throw new OAuthError(0, null, `Can't reach ${url.replace(/^https?:\/\//, "").split("/")[0]}: ${e?.message ?? e}`);
  }
  const text = await res.text();
  if (!res.ok) {
    const { code, message } = oauthError(res.status, text);
    throw new OAuthError(res.status, code, message);
  }
  return JSON.parse(text);
}

/** The server's endpoints, from its discovery documents (RFC 9728, then RFC 8414). */
export async function discover(url) {
  let resourceDoc, serverDoc;
  try {
    resourceDoc = await getJson(`${url}/.well-known/oauth-protected-resource`);
    const issuer = resourceDoc?.authorization_servers?.[0] ?? url;
    serverDoc = await getJson(`${issuer.replace(/\/+$/, "")}/.well-known/oauth-authorization-server`);
  } catch (e) {
    throw new Error(`Can't reach ${url.replace(/^https?:\/\//, "")}: ${e?.message ?? e}`);
  }
  const endpoints = oauthEndpoints(resourceDoc, serverDoc, url);
  if (endpoints.error) throw new Error(endpoints.error);
  return endpoints;
}

/**
 * Signs in to the server at `url` and resolves with the credential to store, or null when
 * cancelled. `session` is the dialog's view of it: `step`, then `link` (the consent page,
 * to copy when no browser opened) while it waits; `onChange()` redraws.
 */
export async function signIn(cx, url, session) {
  const step = (text) => { session.step = text; session.onChange?.(); };
  step("Reaching the server");
  const endpoints = await discover(url);
  step("Registering Herdr");
  const client = (await post(endpoints.register, registrationBody(), true)).client_id;
  if (!client) throw new Error("The server registered no client id");

  const verifier = random(32);
  const challenge = base64url(createHash("sha256").update(verifier).digest("base64"));
  const state = random(16);
  await fs.mkdir(dataDir(), { recursive: true });
  const portFile = `${dataDir()}/signin-${state}.port`;

  step("Starting the listener");
  let ended = null;
  const listening = exec("python3", ["-c", LISTENER_PY, state, portFile, String(LISTEN_SECONDS)], { timeout: (LISTEN_SECONDS + 15) * 1000 })
    .then((r) => (ended = { r }), (e) => (ended = { e }));
  let port = null;
  for (let waited = 0; !port && !ended && waited < 10000; waited += 100) {
    await cx.sleep(100);
    port = Number((await fs.readFile(portFile, "utf8").catch(() => "")).trim()) || null;
  }
  if (!port) {
    await listening.catch(() => null);
    const why = ended?.e?.message ?? ended?.r?.stderr?.trim().split("\n").pop() ?? "it didn't start";
    throw new Error(`Couldn't listen for the browser with python3 (${why}). Use an API key instead.`);
  }
  session.cancel = () => fetch(`http://127.0.0.1:${port}/cancel?state=${state}`).catch(() => null);

  const redirectUri = `http://127.0.0.1:${port}${REDIRECT_PATH}`;
  session.link = authorizeUrl(endpoints, { clientId: client, redirectUri, state, challenge });
  step("Waiting for you in the browser");
  cx.open_url(session.link);
  await listening;
  session.cancel = null;
  session.link = null;
  fs.unlink(portFile).catch(() => null);

  let query = null;
  try {
    query = JSON.parse(ended?.r?.stdout?.trim().split("\n").pop() ?? "");
  } catch {}
  const answer = callbackResult(query, { state, issuer: endpoints.issuer });
  if (answer.cancelled) return null;
  if (answer.error) throw new Error(answer.error);

  step("Signing in");
  const tokens = await post(endpoints.token, {
    grant_type: "authorization_code",
    client_id: client,
    code: answer.code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
    resource: endpoints.resource,
  });
  return tokenRecord({ ...endpoints, client }, tokens);
}

/** New tokens for a credential (the server retires its refresh token). Throws OAuthError;
 *  `invalid_grant` means the sign-in is over (revoked, expired, or renewed elsewhere). */
export async function refresh(cred) {
  if (!cred.refresh) throw new OAuthError(400, "invalid_grant", "No refresh token");
  const tokens = await post(cred.token, { grant_type: "refresh_token", client_id: cred.client, refresh_token: cred.refresh, resource: cred.resource });
  return tokenRecord(cred, tokens);
}

/** Ends the sign-in on the server (the refresh token revokes the whole grant). */
export async function revoke(cred) {
  if (!cred?.revoke || !cred.refresh) return;
  await post(cred.revoke, { token: cred.refresh, token_type_hint: "refresh_token", client_id: cred.client }).catch(() => null);
}
