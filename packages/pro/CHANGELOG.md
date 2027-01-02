# @teslemetry/pro

## 0.4.0

### Minor Changes

- beaa6b3: `getCalendarHistory` also takes `self_consumption`, `power`, `soe` and `savings`, each with its own response type. Tesla documents only `backup` and `energy`, so the other four may change or be missing for a site. The history response types are now exported.
- c1664de: `SseVehicleMetadata` now comes from the generated API types, so its `vehicle_metadata.region` is a required string. The generated client covers the current public API.

### Patch Changes

- 60a704b: Wall Connector charging history requested without a time zone now uses the site's own time zone, and "today" is the current day at the site, so Teslemetry can answer from its cache. Before, it used the time zone of the computer making the request. The first such request reads the site info once to learn the zone. Dates and time zones you give are sent unchanged.
- f23a910: `getTariffPeriods` now returns the right `nextChange` and `upcoming` times during the hour that repeats when daylight saving ends. They could be an hour early, so already past, or an hour late.

## 0.3.1

### Patch Changes

- a618f17: The stream now reconnects by itself when nothing arrives for 30 seconds, for example after a router restart. Before, a connection that went silent without closing could look connected for five minutes while no updates came. Calling `disconnect()` and then `connect()` without waiting no longer hangs the process.

## 0.3.0

### Minor Changes

- b8c1679: The stream now resumes each region from its own position. The new `vehicle_metadata` event (`{ vehicle_metadata: { region }, vin, createdAt }`) names the region (`na` or `eu`) whose cache a vehicle's `cursor` values count, for the rest of the connection or until the next one for that vehicle. The stream keeps the last cursor of each region and sends them back on reconnect as `na_cursor` and `eu_cursor`, so products streamed from the other region are no longer resent whole. `vehicle_metadata` is emitted as its own event on the stream and on the vehicle's stream. Until a server sends it, the `region` an event carries is used instead; a cursor with neither is not kept. Every connection also sends `local=false`, and a first connection sends `na_cursor=0` and `eu_cursor=0`.

  `sse.cursor` and the `stream.cursor` option now take a per-region shape, `TeslemetryStreamCursor`: an object with one cursor per region, such as `{ na: 1520, eu: 87 }`. `sse.cursor` is read-only. A number stored by an earlier version is still accepted and sent as `cursor`, which resumes only the region serving the stream, until the first regional position replaces it. Code that reads `sse.cursor` as a number must accept the object form.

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
