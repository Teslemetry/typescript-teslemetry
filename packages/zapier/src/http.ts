import type { AfterResponseMiddleware, BeforeRequestMiddleware, HttpResponse, ZObject } from "zapier-platform-core";

export const API = "https://api.teslemetry.com";
export const TOKEN_URL = `${API}/oauth/token`;

/**
 * Makes Zapier refresh an access token that has expired instead of sending it.
 * The API counts refused tokens by address and Zapier's customers share
 * addresses, so an expired token can be answered 429, which Zapier only waits
 * on, where a 401 would make it refresh.
 */
export const requireFreshToken: BeforeRequestMiddleware = (request, z, bundle) => {
  const expiresAt = Number(bundle?.authData.expires_at);
  if (request.url !== TOKEN_URL && expiresAt && expiresAt <= Date.now()) {
    throw new z.errors.RefreshAuthError("The access token has expired");
  }
  return request;
};

export const addHeaders: BeforeRequestMiddleware = (request, _z, bundle) => {
  request.headers = { ...request.headers, "X-Library": "zapier-teslemetry" };
  if (request.url !== TOKEN_URL && bundle?.authData.access_token) {
    request.headers.Authorization = `Bearer ${bundle.authData.access_token}`;
  }
  return request;
};

/** The error code of the API's `{ response: null, error, error_description }` answer. */
export function errorCode(response: HttpResponse): string | undefined {
  const code = (response.data as { error?: unknown } | undefined)?.error;
  return typeof code === "string" ? code : undefined;
}

/** The error Zapier shows for a failed request, in the API's own words. */
export function apiError(z: ZObject, response: HttpResponse): Error {
  const description = (response.data as { error_description?: unknown } | undefined)?.error_description;
  const code = errorCode(response);
  const message =
    typeof description === "string" && description
      ? description
      : (code ?? `The Teslemetry API request failed (HTTP ${response.status})`);
  return new z.errors.Error(message, code, response.status);
}

export const throwApiError: AfterResponseMiddleware = (response, z) => {
  if (response.status >= 400 && !response.skipThrowForStatus) throw apiError(z, response);
  return response;
};
