# @teslemetry/api

## 0.20.0

### Minor Changes

- beaa6b3: `getCalendarHistory` also takes `self_consumption`, `power`, `soe` and `savings`, each with its own response type. Tesla documents only `backup` and `energy`, so the other four may change or be missing for a site. The history response types are now exported.
- c1664de: `SseVehicleMetadata` now comes from the generated API types, so its `vehicle_metadata.region` is a required string. The generated client covers the current public API.
- 147e295: The command catalog can now describe a field that takes a number or a string: `CommandField.anyOf` lists each type with its own limits and values. In Node-RED, such a field sends `1` as a number and a name as text, offers its listed values in the editor, and refuses any other value before sending.

### Patch Changes

- 60a704b: Wall Connector charging history requested without a time zone now uses the site's own time zone, and "today" is the current day at the site, so Teslemetry can answer from its cache. Before, it used the time zone of the computer making the request. The first such request reads the site info once to learn the zone. Dates and time zones you give are sent unchanged.
- cf87013: The command catalog follows the current API. In Node-RED, the `order` of `navigation_gps_request` and `navigation_sc_request` can be a number (0 to 3) or a name (`replace`, `prepend` or `append`), and the editor lists both. The `days_of_week` of `add_charge_schedule` can be a list of days or a number from 1 to 127, and a number typed as text is sent as a number.
- c1664de: Six Cybertruck commands, for the light bar, the truck bed light and the trailer light test, are now listed in Node-RED only for a Cybertruck. `remote_seat_heater_request` also takes `seat_position` in place of `heater`, and the custom `parental_controls_enable_setting` can block the browser, theater and arcade.
- f23a910: `getTariffPeriods` now returns the right `nextChange` and `upcoming` times during the hour that repeats when daylight saving ends. They could be an hour early, so already past, or an hour late.

## 0.19.1

### Patch Changes

- 7d7d54e: The stream now reconnects by itself when nothing arrives for 30 seconds, for example after a router restart. Before, a connection that went silent without closing could look connected for five minutes while no updates came. Calling `disconnect()` and then `connect()` without waiting no longer hangs the process.

## 0.19.0

### Minor Changes

- 885b4ed: The stream now resumes each region from its own position. The new `vehicle_metadata` event (`{ vehicle_metadata: { region }, vin, createdAt }`) names the region (`na` or `eu`) whose cache a vehicle's `cursor` values count, for the rest of the connection or until the next one for that vehicle. The stream keeps the last cursor of each region and sends them back on reconnect as `na_cursor` and `eu_cursor`, so vehicles streamed from the other region are no longer resent whole. `vehicle_metadata` is emitted as its own event on the stream and on the vehicle's stream. Until a server sends it, the `region` an event carries is used instead; a cursor with neither is not kept. Every connection also sends `local=false`, and a first connection sends `na_cursor=0` and `eu_cursor=0`.

## 0.18.1

### Patch Changes

- 6c70c39: Send the access token only in the `Authorization` header, never as a `?token=` query parameter, so it stays out of URLs, access logs and history. `@teslemetry/pro`'s customer token exchange and refresh no longer send `X-Library`, which the `/oauth/` CORS preflight rejects, so a browser app can exchange its code.

## 0.18.0

### Minor Changes

- 7857c49: Add `startManualPreconditioning()` and `stopManualPreconditioning()` to start and stop warming the battery for fast charging (firmware 2026.44 or later). A vehicle that refuses answers `result: false` with its reason, such as `START_MANUAL_PRECON_low_battery`.

## 0.17.0

### Minor Changes

- ee1404c: Exports `VEHICLE_COMMANDS` and `ENERGY_COMMANDS`, a catalog of every vehicle and energy site command generated from the public OpenAPI spec: each command's route, label, credit cost and fields with their types, ranges, allowed values and defaults. `pnpm client` regenerates it.

## 0.16.0

### Minor Changes

- 87e3726: Energy sites can now dispatch the Powerwall battery. `dispatchBatteryPower(power_watts, duration_seconds)` runs the battery at a set power (positive discharges, negative charges, up to 100000 W either way) for 1 to 86400 seconds, after which it returns to normal operation by itself. `resumeBatteryOperation()` ends a dispatch early. Energy site metadata now includes `paired`, which is `true` when Teslemetry's key is verified on the gateway so these commands can be sent through the cloud, and `null` until that is known.

  **Breaking (TypeScript types only):** the client is regenerated from the current api, which changes these types:

  - The `AccRail` telemetry field is renamed to `AccessoryRail`.
  - The telemetry fields `AutomaticEmergencyBrakingState`, `CruiseState`, `LifetimeDcChargeEnergyKwh`, `PowerTransferStatus`, `RollingResistanceCoefficient` and `VehicleMassKg` are removed. Code that names any of these in a signal, stream listener or field configuration no longer compiles.
  - The stream's `cursor` query parameter is now typed as a string. What is sent to the server is unchanged.

  The telemetry fields `SelfDrivingSoftwareVersion`, `SemiTrailerLatched` and `SemiVehicleMassKg` are new.

## 0.15.1

### Patch Changes

- bb43c77: The stream now resumes from the last `cursor` received when it reconnects, so the server's snapshot starts after it instead of resending everything. Vehicle `data`, `alerts`, `errors` and `connectivity` event types carry the optional `cursor`.

## 0.15.0

### Minor Changes

- 3d79f6a: Add a `client` option to the `Teslemetry` constructor. Set it to your app's name and version, such as `"my-app/1.2.3"`, and the SDK sends it as an `X-Client` header on every request. `X-Library` is unchanged.

## 0.14.0

### Minor Changes

- 89cbe8f: Add `TeslemetryStream.ingest(data, vin?, metadata?, createdAt?)` and `TeslemetryVehicleStream.ingest(data, metadata?, createdAt?)` to dispatch externally sourced signals (e.g. BLE) as native `data` events, without a connection.

### Patch Changes

- e72e709: Build against `tesla-fleet-api` 0.4, importing its `tariff`, `const` and `types` subpaths instead of the removed `dist/...` deep imports. The bundled output is unchanged in behaviour and still has no runtime `tesla-fleet-api` dependency.
- 09aebd2: `ingest()` now drops `state`, `site_id` and `totals` from `metadata`, which previously sent the event down the wrong path, so `data` listeners and `onSignal()` callbacks missed it.

## 0.13.3

### Patch Changes

- e5f82a7: Fix `Teslemetry.vehicle(vin)` and `Teslemetry.energySite(id)` throwing "already exists" when the product was already registered, and correct method names, signal names and examples in the README, `llms.txt` and example headers.

## 0.13.2

### Patch Changes

- 1bf8e8c: Fix four bugs:

  - Passing `stream: { vin }` to `new Teslemetry()` no longer throws a `TypeError` during construction.
  - `TeslemetryVehicleStream.getConfig()` now sends the request through the configured client (token and region), and a 404 now logs a warning instead of throwing.
  - `getRegion()` now returns `null` instead of an unchecked value when the server sends no `x-region` header or an unrecognized one. The response interceptor also ignores an unrecognized region, so it no longer switches the base URL to it.
  - Energy-site polling errors are now passed to `logger.warn` as a method call, so a class-based logger keeps its `this`.

  The `api.ts` example no longer prints the access token.

## 0.13.1

### Patch Changes

- e119ea2: `createProducts()` now falls back to the model name (vehicles) or "Unnamed" (energy sites) when the api sends an empty product name, not only when the name is missing.

## 0.13.0

### Minor Changes

- 0ada305: Add the `wall_connector_totals` stream event: per-Wall-Connector daily Wh totals keyed by DIN (`totals`), with the installation-local `date`, on both `TeslemetryStream` and `TeslemetryEnergySiteStream`. It is now a valid `topics` name, and `startLocalCache()` replays the last value to new listeners. The generated client was regenerated from the live spec.

## 0.12.1

### Patch Changes

- d2263b2: Reset the stream reconnect backoff as soon as any traffic (including a blank keep-alive) arrives on the SSE connection, so a single dropped socket after earlier failures no longer causes a long gap before reconnecting.
- d321ce1: Fix the stream's `cache` option never reaching the server: the request was sent as `/sse/??cache=...`, so the server read the key as `?cache` and always replayed its last known state. The URL is now well-formed (`/sse/?cache=...`). The default is unchanged - a stream created without `cache` still sends `cache=true` and still gets the replay - but a caller that passes `cache: false` (or `cache: { cloud: false }`) now really gets no replay on connect. Also exports the `TeslemetryStreamOptions` type.
- 19832b3: Fix the stream reconnect loop. A connection the server ends cleanly (as it does to every open stream on shutdown) is now treated as a disconnect: `disconnect` and `stream_error` are emitted and the reconnect waits for the backoff, instead of reconnecting in a tight loop with no events. `connect` is now emitted when the server's first chunk arrives rather than before the request is sent, so a rejected or hanging attempt no longer reports a connection. The reconnect backoff is capped at 60 seconds instead of 10 minutes.

## 0.12.0

### Minor Changes

- e15de8e: Updated to match upstream schema

## 0.11.3

### Patch Changes

- 57d1415: Stop logging the full response URL (including the `?token=...` access token query string) in the client's debug log - only the response path and status are logged now. Any consumer that wires a `logger` was previously writing live credentials into its own logs.

## 0.11.2

### Patch Changes

- b5c8b63: Add Cybercab ("A") to VIN-based model detection: `useTeslaModel` now decodes the 4th VIN character "A" to "Cybercab", and the Homebridge information service's model-name extraction recognizes "Cybercab" in the vehicle name.
- 0be2d1b: Bump `tesla-fleet-api` to 0.3.0 and consume its exported `Models` map (deep-imported from `tesla-fleet-api/dist/types/vehicle.js`) instead of a local copy for VIN-based model detection. `useTeslaModel()`'s public behavior and test coverage are unchanged, including Cybercab ("A").
- f17e85c: Add `charge_schedule_data` and `preconditioning_schedule_data` to `VehicleDataEndpoints`, matching the endpoint list the generated client documents for `GET /api/1/vehicles/{vin}/vehicle_data`. The hand-maintained union had drifted behind those two endpoints.

## 0.11.1

### Patch Changes

- c170974: `TeslemetryStream.close()`/`disconnect()` now abort the in-flight SSE fetch/reader and cancel any pending reconnect backoff wait immediately, instead of only flipping `active` to `false` and leaving the request/timer running until it naturally times out or fires (up to 10 minutes). Both methods are now awaitable, so callers can sequence teardown before reinitializing without leaking HTTP streams or timers.

## 0.11.0

### Minor Changes

- 288440b: Adds `getTariffPeriods` and the `TariffContentV2` type it consumes, re-exported from the package root. The implementation is bundled in from `tesla-fleet-api` at build time (a devDependency, inlined by tsdown) - consumers get tariff resolution without taking a runtime dependency on `tesla-fleet-api` themselves.

### Patch Changes

- 7265d49: Unblock the `pnpm client` codegen script, which was crashing outright on this repo's pinned toolchain (`@hey-api/openapi-ts@0.88.0` against `typescript@7.0.2`, `TypeError: Cannot read properties of undefined (reading 'LineFeed')`) - `@hey-api/openapi-ts` bumped to a `next` prerelease that dropped its runtime dependency on the `typescript` package entirely (no stable release with this fix exists yet). Regenerating the client against the current API spec also picked up: the general SSE route's path param renaming from `vin` to `id` (`getSseByVin_` -> `getSseById_`), and a wider surface of schema changes accumulated since the client was last regenerated.
- 387add0: Add HomeKit accessories for two of the four telemetry signals selected in the 2026-07-29 field-parity audit that have a clean HomeKit concept: a `WindowCovering` for the Cybertruck's tonneau cover (`TonneauOpenPercent`/`closure({ tonneau })`, `TargetPosition` restricted to 0/100 since the vehicle command is open/close only), and a read-only `ContactSensor` for `RearDefrostEnabled` (no rear-specific command exists, so it's display-only rather than a fake-writable `Switch`). The tonneau service is gated to Cybertruck vehicles via `@teslemetry/api`'s newly-exported `useTeslaModel(vin)` helper. The other two selected signals - the FSD mileage counters (`MilesSinceReset`, `SelfDrivingMilesSinceReset`) and `LifetimeEnergyGainedRegen` - have no stock HomeKit characteristic for arbitrary distance or energy values, so they're intentionally left unmapped rather than forced onto an unrelated sensor type.
- 4b5cf92: Align the `energy_totals` SSE event type with the server's trimmed payload (Teslemetry/api#321): `product_type`, `topic`, and `url` are no longer part of the event, and `isCache` is now typed `?: true` (present only on a connect-time snapshot replay, omitted on every live publish) instead of a plain boolean. Adoption of this event was zero prior to today's release, so no deprecation cycle is needed.

## 0.10.0

### Minor Changes

- 9cd3c30: Add `live_status`/`site_info` energy SSE events to `TeslemetryStream`, mirroring the existing vehicle event surface. `sse.getEnergySite(id)` returns a `TeslemetryEnergySiteStream` (analogous to `getVehicle`) that emits these events and replays the local cache to new listeners; account-wide and single-site streams both work through the existing optional-id connection mechanism. Forward-compatible and inert until the backend's energy SSE feature (flag-gated) is enabled.
- dba83c5: Add the `energy_totals` energy SSE event to `TeslemetryStream`/`TeslemetryEnergySiteStream`, mirroring the existing `live_status`/`site_info` event surface. The event carries a compact, typed cumulative-totals object (`EnergyHistoryTotals`) plus the canonical REST `url` to re-fetch the full calendar history document - it never carries the full time_series/events payload itself. Silence on this event means no change since the last server-side poll, not staleness. Purely additive; existing event contracts are unchanged.
- 1908085: Add typed support for the API's SSE topic-selection and tariff-v2 protocol changes:

  - `stream.topics` opt-in on `Teslemetry`/`TeslemetryStream` selects an exact comma-separated topic allowlist, either exact wire names or the bundled `SSE_TOPIC_PRESETS` (`vehicleFull`, `vehicleCore`, `energyLive`, `energyFullState`, `account`), expanded client-side before connecting. Omitting `topics` keeps legacy-all behavior forever.
  - New `tariff_content_v2` event on `TeslemetryStream`/`TeslemetryEnergySiteStream`; a `null` body is the server's explicit tariff-removal signal, distinct from "no update yet".
  - `site_info` events no longer carry tariff fields (matches the server's slim `site_info` schema); existing `site_info` listeners keep working unchanged.
  - `TeslemetryEnergySiteStream.siteInfoDocument` composes the cached slim `site_info` with the last received tariff piece into a whole-document view.

  Purely additive; existing event contracts are unchanged.

## 0.9.0

### Minor Changes

- 1445aa6: Add wrapper methods on `TeslemetryEnergyApi` for the remaining generated energy-command functions: `getPrograms()`, `sendCommand()`, `getCommandSystemInfo()`, `getCommandNetworkingStatus()`, `getCommandAuthorizedClients()`, `getCommandSignedCommandsPublicKey()`, `getCommandWifiScan()`, `getCommandDeviceCert()`, `scheduleBackupEvent()`, `cancelBackupEvent()`, `setLocalSiteConfig()`, `setIslandMode()`, `addAuthorizedClient()`, and `removeAuthorizedClient()`. These cover Powerwall/gateway networking diagnostics, guest-client (installer) access management, and scheduled backup-event control, which previously required calling the generated client functions directly.
- 2d1d852: Add `getTariff()` to `TeslemetryEnergyApi`, a typed accessor for the site's time-of-use tariff (`tariff_id`, `tariff_content`, `tariff_content_v2`). No dedicated tariff endpoint exists in the Fleet API, so this reads the fields out of `getSiteInfo()` rather than issuing a new request.

## 0.8.0

### Minor Changes

- a06f296: Add `TeslemetryEnergyApi.setTimeOfUseSettings()` to write an energy site's time-of-use tariff (buy/sell rate schedule), mirroring the `/api/1/energy_sites/{id}/time_of_use_settings` endpoint. Previously the client only exposed tariff reads via `getSiteInfo()`.

### Patch Changes

- 0a00bb9: Fix `speedLimitClearPinAdmin()` sending no request body at all, which stripped the Content-Type header and made the Fleet API reject the call. Also fix an SSE `vin` type mismatch when dispatching account-wide `credits` events (no behavior change).

## 0.7.1

### Patch Changes

- 4405c76: Fix streaming field-update failures logging a bare, contextless error message (e.g. just "Not Found") with no indication of which vehicle or fields failed. The log now includes the VIN and the full error.

## 0.7.0

### Minor Changes

- a73ad21: Stop the SSE stream from reconnect-looping forever on persistent authentication failure, and surface stream errors as typed events.
  - Every connection failure now flows through `TeslemetryStream`'s reconnect loop (the generated client previously retried internally, swallowing errors and reusing the original access token forever), so the access token callback is re-resolved on every reconnect and a refreshed token is actually picked up.
  - New `stream_error` event on every failed attempt: `{ error, status?, retries }`.
  - On a `401`/`403` the stream reconnects once immediately with a freshly resolved token; a second consecutive auth rejection stops the stream and emits a terminal `auth_failure` event carrying a new `TeslemetryStreamAuthError` (with `.status`) instead of retrying forever. The failure streak resets when genuine events arrive. Call `connect()` again to resume after re-authenticating.

### Patch Changes

- 502932c: Updated API routes

## 0.6.13

### Patch Changes

- 0b18bc3: Fix timezone handling in telemetry history API calls

  - Format dates as RFC3339 with local timezone offset instead of UTC
  - Default time_zone parameter to local IANA timezone

- 1a40778: Field updates no longer throw when nothing changed, but return a boolean instead
- a18f277: Add energy command endpoint

## 0.6.12

### Patch Changes

- 54c358b: Fix timezone bug in date formatting for telemetry history API calls

## 0.6.11

### Patch Changes

- 8fedd76: Fix bug with sendCache

## 0.6.10

### Patch Changes

- 6291669: Standardize SSE event handling to use EventEmitter pattern:

  - Remove `onConnection()` helper method - use `on("connect")` and `on("disconnect")` instead
  - Add `"all"` event type to subscribe to all SSE events at once
  - Update documentation and examples to reflect new patterns

  Fix unhandled promise rejections in SSE streaming:

  - Add error handling to `connect()` method's internal connection loop
  - `updateFields()` now returns a promise that resolves/rejects when the debounced update completes
  - Multiple calls within the debounce window share the same promise
  - `addField()` now properly returns the promise from `updateFields()`

  Refactor `updateFields()` internals:

  - Consolidate batch state into single `_fieldUpdateBatch` object
  - Extract flush logic into `_flushFieldUpdate()` method
  - Use Deferred pattern for cleaner promise handling

## 0.6.9

### Patch Changes

- 5d045ee: Fix the streaming types

## 0.6.8

### Patch Changes

- 818f55a: Updated client types, and increaed fields debounce
- 1fb55c4: Fix getApi1EnergySitesByIdTelemetryHistory date inputs

## 0.6.7

### Patch Changes

- e887196: Allow dates to be undefined and excluded from the API calls.

## 0.6.6

### Patch Changes

- b7c2726: Fix types for calandarHistory

## 0.6.5

### Patch Changes

- 3ecc77d: Cache and refresh history endpoints

## 0.6.4

### Patch Changes

- 5cce64e: Add emit to history data polling, and add sumEnergyHistory helper

## 0.6.3

### Patch Changes

- 06d4767: Add more energy API to schedule, and also add better typing with overloads to getCalendarHistory

## 0.6.2

### Patch Changes

- 410733e: Added error handling to scheduled energy API calls, and added event emitters to other classes

## 0.6.1

### Patch Changes

- 6838cdd: Add throwOnError option but default to true.

## 0.6.0

### Minor Changes

- d6211a7: createProducts now throws on error, such as a lack of subscription. User and Charging are automatically created now.

## 0.5.6

### Patch Changes

- eb0401e: Improve getCalendarHistory in Energy API

## 0.5.5

### Patch Changes

- 51f1009: Fixed reuse type
- 28ec7a5: Add cache prop to the vehicle stream

## 0.5.4

### Patch Changes

- 41d70db: Updated SSE types

## 0.5.3

### Patch Changes

- 504efa2: Add energy cache and reuse

## 0.5.2

### Patch Changes

- 3fdbfc1: Updated site_info schema

## 0.5.1

### Patch Changes

- c082ab4: Added cache on listen

## 0.5.0

### Minor Changes

- c0b252c: Rework createProducts to use metadata instead, and add energy refresh system

### Patch Changes

- 6a1af6a: Bump to re-release

## 0.4.0

### Minor Changes

- 5afef9b: Refactor to use native event emitters, and add emitters for API get requests.

## 0.3.0

### Minor Changes

- e1447a5: Allow for dynamic (OAuth2) access tokens

## 0.2.2

### Patch Changes

- 6ff4699: Fix some types

## 0.2.1

### Patch Changes

- e427dde: Fix wake return type

## 0.2.0

### Minor Changes

- 864dbb2: Public release

## 0.1.0

### Minor Changes

- Updated SDK documentation

## 0.0.2

### Patch Changes

- 8f87243: Added fields endpoint
- 8f87243: Fixed the return value of a few base API methods
- c7c7dce: Added root createProducts endpoint
- 3b47ce6: Remove controller and fix connected prop
- c7c7dce: Add single options object and add ability to disable stream cache
