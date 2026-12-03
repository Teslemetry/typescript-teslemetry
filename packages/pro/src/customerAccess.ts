// A business's customer app gets a customer access token for one customer
// through OAuth authorization code with PKCE: the customer approves at
// /oauth/authorize and the app redeems the code at /oauth/token. The token
// is then passed to `new Teslemetry(...)` like any other access token.

import { createClient } from "./client/client/index.js";
import { postOauthToken } from "./client/sdk.gen.js";
import pkg from "../package.json" with { type: "json" };

const BASE_URL = "https://api.teslemetry.pro";

/** A customer access token, its rotating refresh token and when the access token expires. */
export interface CustomerTokens {
  accessToken: string;
  refreshToken: string;
  /** Expiry of `accessToken`, in milliseconds since the epoch, from the server's `expires_in`. */
  expiresAt: number;
}

export interface CustomerAuthorization {
  /** Send the customer's browser here to approve sharing with the business. */
  url: string;
  /** Keep until the redirect returns, then pass to `exchangeCustomerCode`. */
  codeVerifier: string;
  /** Check that the redirect returns this value before redeeming its code. */
  state: string;
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const randomString = () =>
  base64url(globalThis.crypto.getRandomValues(new Uint8Array(32)));

/**
 * Builds the authorization URL for a customer, with a fresh PKCE verifier and state.
 * @param options.clientId - The registered app's client id: `pro_` and the business id.
 * @param options.redirectUri - One of the app's registered redirect URIs, exactly.
 */
export async function createCustomerAuthorization(options: {
  clientId: string;
  redirectUri: string;
  state?: string;
}): Promise<CustomerAuthorization> {
  const codeVerifier = randomString();
  const state = options.state ?? randomString();
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(codeVerifier),
  );
  const url = new URL("/oauth/authorize", BASE_URL);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    state,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: "S256",
  }).toString();
  return { url: url.toString(), codeVerifier, state };
}

const tokenClient = () =>
  createClient({
    baseUrl: BASE_URL,
    headers: { "X-Library": `typescript teslemetry-pro ${pkg.version}` },
    throwOnError: true,
  });

const toTokens = (data: {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}): CustomerTokens => ({
  accessToken: data.access_token,
  refreshToken: data.refresh_token,
  expiresAt: Date.now() + data.expires_in * 1000,
});

/**
 * Redeems the code the authorization redirect returned for a customer access token.
 */
export async function exchangeCustomerCode(options: {
  clientId: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<CustomerTokens> {
  const { data } = await postOauthToken({
    client: tokenClient(),
    body: {
      grant_type: "authorization_code",
      client_id: options.clientId,
      code: options.code,
      redirect_uri: options.redirectUri,
      code_verifier: options.codeVerifier,
    },
  });
  return toTokens(data);
}

/**
 * Renews a customer access token. The refresh token rotates: store the
 * returned `refreshToken`, the one sent stops working.
 */
export async function refreshCustomerTokens(options: {
  clientId: string;
  refreshToken: string;
}): Promise<CustomerTokens> {
  const { data } = await postOauthToken({
    client: tokenClient(),
    body: {
      grant_type: "refresh_token",
      client_id: options.clientId,
      refresh_token: options.refreshToken,
    },
  });
  return toTokens(data);
}

/**
 * Returns an access-token callback for `new Teslemetry(...)` that renews the
 * customer access token shortly before it expires, at most once at a time.
 * @param options.onRefresh - Called with each renewed set, to persist the rotated refresh token.
 */
export function customerTokenProvider(options: {
  clientId: string;
  tokens: CustomerTokens;
  onRefresh?: (tokens: CustomerTokens) => void | Promise<void>;
  /** Renew this many milliseconds before expiry. Default 60000. */
  marginMs?: number;
}): () => Promise<string> {
  let tokens = options.tokens;
  let pending: Promise<CustomerTokens> | undefined;
  const margin = options.marginMs ?? 60_000;
  return async () => {
    if (Date.now() < tokens.expiresAt - margin) return tokens.accessToken;
    pending ??= (async () => {
      const renewed = await refreshCustomerTokens({
        clientId: options.clientId,
        refreshToken: tokens.refreshToken,
      });
      tokens = renewed;
      await options.onRefresh?.(renewed);
      return renewed;
    })().finally(() => {
      pending = undefined;
    });
    return (await pending).accessToken;
  };
}
