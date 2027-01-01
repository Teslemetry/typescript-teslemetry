import { API, error } from "./http.js";
import type { Connection } from "./types.js";

// A public client: it has no secret, and PKCE protects the code.
const CLIENT_ID = "make";
const TOKEN_URL = `${API}/oauth/token`;

const tokens = {
  data: {
    accessToken: "{{body.access_token}}",
    refreshToken: "{{body.refresh_token}}",
    expires: "{{addSeconds(now, body.expires_in)}}",
  },
  error,
};

export const connection: Connection = {
  label: "Teslemetry",
  parameters: [],
  api: {
    authorize: {
      url: "https://teslemetry.com/connect",
      // One uuid has 36 characters, and PKCE needs 43 or more.
      temp: { codeVerifier: "{{uuid + uuid}}" },
      qs: {
        client_id: CLIENT_ID,
        response_type: "code",
        redirect_uri: "{{oauth.localRedirectUri}}",
        // Make has no base64url function, although its documentation uses one.
        code_challenge:
          "{{replace(replace(replace(sha256(temp.codeVerifier, 'base64'), '/[+]/g', '-'), '/[/]/g', '_'), '/=/g', '')}}",
        code_challenge_method: "S256",
      },
      response: { temp: { code: "{{query.code}}" } },
    },
    token: {
      url: TOKEN_URL,
      method: "POST",
      type: "urlencoded",
      body: {
        grant_type: "authorization_code",
        client_id: CLIENT_ID,
        code: "{{temp.code}}",
        redirect_uri: "{{oauth.localRedirectUri}}",
        code_verifier: "{{temp.codeVerifier}}",
      },
      response: tokens,
      log: {
        sanitize: [
          "request.body.code",
          "request.body.code_verifier",
          "response.body.access_token",
          "response.body.refresh_token",
        ],
      },
    },
    refresh: {
      condition: "{{data.expires < addMinutes(now, 5)}}",
      url: TOKEN_URL,
      method: "POST",
      type: "urlencoded",
      body: {
        grant_type: "refresh_token",
        client_id: CLIENT_ID,
        refresh_token: "{{data.refreshToken}}",
      },
      response: tokens,
      log: {
        sanitize: ["request.body.refresh_token", "response.body.access_token", "response.body.refresh_token"],
      },
    },
    info: {
      url: `${API}/api/metadata`,
      headers: { Authorization: "Bearer {{connection.accessToken}}" },
      response: {
        metadata: {
          type: "text",
          value:
            "{{ifempty(first(toArray(body.vehicles)).value.name, ifempty(first(toArray(body.energy_sites)).value.name, body.uid))}}",
        },
        error,
      },
      log: { sanitize: ["request.headers.authorization"] },
    },
  },
};
