export const API = "https://api.teslemetry.com";

const reason = "{{ifempty(body.error_description, ifempty(body.error, 'Teslemetry gave no reason'))}}";

// No type at the top level: it would replace Make's own types, and a 429 has to
// stay a RateLimitError for Make to try again.
export const error = {
  message: `[{{statusCode}}] ${reason}`,
  "401": { type: "InvalidAccessTokenError", message: `[{{statusCode}}] ${reason}` },
};

/** What every request of a module, RPC or webhook starts from. A connection does not use it. */
export const base = {
  baseUrl: API,
  headers: {
    Authorization: "Bearer {{connection.accessToken}}",
    "X-Library": "make-teslemetry",
  },
  response: { error },
  log: { sanitize: ["request.headers.authorization"] },
};
