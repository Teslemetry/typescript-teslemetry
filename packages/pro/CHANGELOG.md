# @teslemetry/pro

## 0.2.1

### Patch Changes

- 6c70c39: Send the access token only in the `Authorization` header, never as a `?token=` query parameter, so it stays out of URLs, access logs and history. `@teslemetry/pro`'s customer token exchange and refresh no longer send `X-Library`, which the `/oauth/` CORS preflight rejects, so a browser app can exchange its code.

## 0.2.0

### Minor Changes

- e6d151e: Add customer app support: `createCustomerAuthorization`, `exchangeCustomerCode`, `refreshCustomerTokens` and `customerTokenProvider` for customer access tokens, `api.me()` and `api.endSharing()`, and a `cursor` stream option with `sse.cursor` to resume a stream across runs. Regenerate the client from the live teslemetry.pro spec.

## 0.1.2

### Patch Changes

- bb43c77: The stream now resumes from the last `cursor` received when it reconnects, so the server's snapshot starts after it instead of resending everything. Vehicle `data`, `alerts`, `errors` and `connectivity` event types carry the optional `cursor`.

## 0.1.1

### Patch Changes

- e72e709: Build against `tesla-fleet-api` 0.4, importing its `tariff`, `const` and `types` subpaths instead of the removed `dist/...` deep imports. The bundled output is unchanged in behaviour and still has no runtime `tesla-fleet-api` dependency.

## 0.1.0

### Minor Changes

- Initial release: a copy of `@teslemetry/api` with its client generated from the Teslemetry for Business schema (`https://api.teslemetry.pro/openapi.yaml`). It talks to `api.teslemetry.pro`, discovers consented products through `GET /api/business/products`, and emits the business stream's `product` event. Wrappers for routes the business API does not serve are not included.
