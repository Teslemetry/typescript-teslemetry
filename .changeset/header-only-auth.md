---
"@teslemetry/pro": patch
"@teslemetry/api": patch
"@teslemetry/node-red-contrib-teslemetry": patch
---

Send the access token only in the `Authorization` header, never as a `?token=` query parameter, so it stays out of URLs, access logs and history. `@teslemetry/pro`'s customer token exchange and refresh no longer send `X-Library`, which the `/oauth/` CORS preflight rejects, so a browser app can exchange its code.
