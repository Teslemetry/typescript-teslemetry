import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createCustomerAuthorization,
  customerTokenProvider,
  exchangeCustomerCode,
  refreshCustomerTokens,
} from "../src/customerAccess.js";
import { Teslemetry } from "../src/Teslemetry.js";

const silentLogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };

const tokenResponse = (n: number, expiresIn = 3580) =>
  Response.json({
    access_token: `cat.access-${n}`,
    token_type: "Bearer",
    expires_in: expiresIn,
    refresh_token: `NA.biz.uidkey.app.refresh-${n}`,
  });

test("createCustomerAuthorization builds an S256 authorize URL for its verifier", async () => {
  const auth = await createCustomerAuthorization({
    clientId: "pro_biz",
    redirectUri: "com.example.app:/oauth",
  });
  const url = new URL(auth.url);

  assert.equal(url.origin + url.pathname, "https://api.teslemetry.pro/oauth/authorize");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("client_id"), "pro_biz");
  assert.equal(url.searchParams.get("redirect_uri"), "com.example.app:/oauth");
  assert.equal(url.searchParams.get("state"), auth.state);
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.match(auth.codeVerifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(
    url.searchParams.get("code_challenge"),
    createHash("sha256").update(auth.codeVerifier).digest("base64url"),
  );
});

test("exchangeCustomerCode posts the code grant and returns tokens with an expiry", async (t) => {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (request: Request) => {
    assert.equal(request.url, "https://api.teslemetry.pro/oauth/token");
    assert.equal(request.headers.get("authorization"), null);
    // The /oauth/ CORS preflight does not allow X-Library.
    assert.equal(request.headers.get("x-library"), null);
    bodies.push(await request.json());
    return tokenResponse(1, 100);
  });
  const before = Date.now();

  const tokens = await exchangeCustomerCode({
    clientId: "pro_biz",
    code: "NAcode",
    redirectUri: "https://example.com/cb",
    codeVerifier: "v".repeat(43),
  });

  assert.deepEqual(bodies[0], {
    grant_type: "authorization_code",
    client_id: "pro_biz",
    code: "NAcode",
    redirect_uri: "https://example.com/cb",
    code_verifier: "v".repeat(43),
  });
  assert.equal(tokens.accessToken, "cat.access-1");
  assert.equal(tokens.refreshToken, "NA.biz.uidkey.app.refresh-1");
  assert.ok(tokens.expiresAt >= before + 100_000 && tokens.expiresAt <= Date.now() + 100_000);
});

test("refreshCustomerTokens posts the refresh grant", async (t) => {
  const bodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (request: Request) => {
    bodies.push(await request.json());
    return tokenResponse(2);
  });

  const tokens = await refreshCustomerTokens({
    clientId: "pro_biz",
    refreshToken: "NA.biz.uidkey.app.refresh-1",
  });

  assert.deepEqual(bodies[0], {
    grant_type: "refresh_token",
    client_id: "pro_biz",
    refresh_token: "NA.biz.uidkey.app.refresh-1",
  });
  assert.equal(tokens.accessToken, "cat.access-2");
});

test("customerTokenProvider reuses a live token and refreshes an expiring one once", async (t) => {
  let refreshes = 0;
  t.mock.method(globalThis, "fetch", async () => tokenResponse(++refreshes + 1));
  const rotated: string[] = [];
  const provider = customerTokenProvider({
    clientId: "pro_biz",
    tokens: {
      accessToken: "cat.access-1",
      refreshToken: "NA.biz.uidkey.app.refresh-1",
      expiresAt: Date.now() + 30_000,
    },
    onRefresh: (tokens) => {
      rotated.push(tokens.refreshToken);
    },
  });

  const [a, b] = await Promise.all([provider(), provider()]);
  assert.equal(a, "cat.access-2");
  assert.equal(b, "cat.access-2");
  assert.equal(await provider(), "cat.access-2");
  assert.equal(refreshes, 1);
  assert.deepEqual(rotated, ["NA.biz.uidkey.app.refresh-2"]);
});

test("me() and endSharing() call /api/business/me with the customer access token", async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (request: Request) => {
    calls.push(`${request.method} ${new URL(request.url).pathname} ${request.headers.get("authorization")}`);
    return request.method === "GET"
      ? Response.json({ response: { customer: "pseudonym", ref: null, products: [] } })
      : Response.json({ response: { status: "ended", revoked: 1, customer: "pseudonym" } });
  });
  const teslemetry = new Teslemetry("cat.access-1", { region: "na", logger: silentLogger });

  const me = await teslemetry.api.me();
  const ended = await teslemetry.api.endSharing();

  assert.equal(me.response.customer, "pseudonym");
  assert.equal(ended.response.status, "ended");
  assert.deepEqual(calls, [
    "GET /api/business/me Bearer cat.access-1",
    "DELETE /api/business/me Bearer cat.access-1",
  ]);
});
