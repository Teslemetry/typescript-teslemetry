import type { Authentication, Bundle, ZObject } from "zapier-platform-core";
import { API, TOKEN_URL } from "./http.js";

// A public client: it has no secret, and PKCE protects the code.
const CLIENT_ID = "zapier";

async function requestTokens(z: ZObject, body: Record<string, string>) {
  const { data } = await z.request<{ access_token: string; refresh_token: string; expires_in: number }>({
    url: TOKEN_URL,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: { client_id: CLIENT_ID, ...body },
  });
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: String(Date.now() + data.expires_in * 1000),
  };
}

const getAccessToken = (z: ZObject, { inputData }: Bundle) =>
  requestTokens(z, {
    grant_type: "authorization_code",
    code: inputData.code as string,
    redirect_uri: inputData.redirect_uri as string,
    code_verifier: inputData.code_verifier as string,
  });

const refreshAccessToken = (z: ZObject, { authData }: Bundle) =>
  requestTokens(z, { grant_type: "refresh_token", refresh_token: authData.refresh_token as string });

type Named = Record<string, { name?: string }>;

/** Checks the connection, and names it after the account's vehicles and energy sites. */
async function test(z: ZObject) {
  const { data } = await z.request<{ uid: string; vehicles?: Named; energy_sites?: Named }>(`${API}/api/metadata`);
  const names = [...Object.entries(data.vehicles ?? {}), ...Object.entries(data.energy_sites ?? {})].map(
    ([id, product]) => product.name || id,
  );
  return { label: names.slice(0, 3).join(", ") || data.uid };
}

export default {
  type: "oauth2",
  oauth2Config: {
    authorizeUrl: {
      url: "https://teslemetry.com/connect",
      params: {
        client_id: CLIENT_ID,
        state: "{{bundle.inputData.state}}",
        redirect_uri: "{{bundle.inputData.redirect_uri}}",
        response_type: "code",
      },
    },
    getAccessToken,
    refreshAccessToken,
    autoRefresh: true,
    enablePkce: true,
  },
  fields: [{ key: "expires_at", type: "string", required: false, computed: true }],
  test,
  connectionLabel: "{{label}}",
} satisfies Authentication;
