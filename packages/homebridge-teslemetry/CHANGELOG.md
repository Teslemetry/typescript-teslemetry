# @teslemetry/homebridge-teslemetry

## 1.3.0

### Minor Changes

- 3f7f3fb: Ask for Node.js 22 or newer, the oldest version the tests run on. On Node.js 18 or 20, installing shows an engine warning, or fails where engine checks are strict.

### Patch Changes

- 60a704b: Energy site settings (backup reserve, operation mode, storm watch and grid charging) now follow the live stream. Homebridge asks for them once at start instead of every 30 seconds.
- Updated dependencies [60a704b]
- Updated dependencies [beaa6b3]
- Updated dependencies [c1664de]
- Updated dependencies [cf87013]
- Updated dependencies [147e295]
- Updated dependencies [c1664de]
- Updated dependencies [f23a910]
  - @teslemetry/api@0.20.0

## 1.2.16

### Patch Changes

- b4a8d7a: HomeKit no longer shows a door or Sentry Mode state the vehicle has not reported. Each door sensor shows a fault after Homebridge starts, until the vehicle first reports that door. Sentry Mode keeps its last known state when the vehicle reports it as unknown, instead of turning on. Door updates no longer log an error.
- Updated dependencies [7d7d54e]
  - @teslemetry/api@0.19.1

## 1.2.15

### Patch Changes

- Updated dependencies [885b4ed]
  - @teslemetry/api@0.19.0

## 1.2.14

### Patch Changes

- Updated dependencies [6c70c39]
  - @teslemetry/api@0.18.1

## 1.2.13

### Patch Changes

- Updated dependencies [7857c49]
  - @teslemetry/api@0.18.0

## 1.2.12

### Patch Changes

- Updated dependencies [ee1404c]
  - @teslemetry/api@0.17.0

## 1.2.11

### Patch Changes

- Updated dependencies [87e3726]
  - @teslemetry/api@0.16.0

## 1.2.10

### Patch Changes

- Updated dependencies [bb43c77]
  - @teslemetry/api@0.15.1

## 1.2.9

### Patch Changes

- 3d79f6a: Send an `X-Client` header with the package name and version on every Teslemetry API request.
- Updated dependencies [3d79f6a]
  - @teslemetry/api@0.15.0

## 1.2.8

### Patch Changes

- Updated dependencies [e72e709]
- Updated dependencies [09aebd2]
- Updated dependencies [89cbe8f]
  - @teslemetry/api@0.14.0

## 1.2.7

### Patch Changes

- Updated dependencies [e5f82a7]
  - @teslemetry/api@0.13.3

## 1.2.6

### Patch Changes

- Updated dependencies [1bf8e8c]
  - @teslemetry/api@0.13.2

## 1.2.5

### Patch Changes

- e119ea2: Discovery no longer gives up when Teslemetry cannot be reached at start: it retries until it succeeds, waiting at most 5 minutes between tries. Until a cached accessory is set up, HomeKit writes to it fail instead of reporting success and sending nothing; after 5 minutes of failed discovery its tiles show No Response. A product that fails to set up no longer keeps the others out of HomeKit, and an empty vehicle or site name falls back to a default. A vehicle outside the subscription or unable to stream (unpaired virtual key, streaming toggle off, missing `vehicle_device_data` scope) gets one plain log line; if it was already in HomeKit its tiles show No Response, otherwise it is not added. The legacy 0.4.x config keys `ignore_vin` and `ignore_site` are read again.
- 260411e: A command that fails after HomeKit was answered no longer puts back a value that telemetry has since reported. A lock command that timed out after the car locked left the Home app showing "Unlocking" on a locked car.
- fbdd832: Recover and report stream trouble. After the access token is rejected twice, the stream now tries again every 5 minutes instead of stopping until a restart. While the token is rejected or the subscription has lapsed (HTTP 402), every accessory shows No Response and commands fail; a plain reconnect keeps the last-known values. Stream errors are logged as one line that names the cause (`access token rejected`, `subscription required`, `too many connections`), without a stack trace.
- Updated dependencies [e119ea2]
  - @teslemetry/api@0.13.1

## 1.2.4

### Patch Changes

- Updated dependencies [0ada305]
  - @teslemetry/api@0.13.0

## 1.2.3

### Patch Changes

- 9f2227f: Stop the Powerwall "Grid Charging" switch from rewriting the site's export rule. Toggling it used to send an export rule alongside the grid charging flag, silently switching sites set to export (`battery_ok` or `pv_only`) to `never` and inventing a rule for sites with none; it now sends only the grid charging flag.
- fda923a: Report what a command actually did. A command the API refuses (`result: false`) now fails in HomeKit with its reason in the log instead of showing as done, except for the benign reasons `already_set`, `not_charging` and `requested`. A command that takes longer than HomeKit's 9 second limit, such as one that first wakes the car, is no longer reported as failed: HomeKit is answered just before the limit and the tile is put back if the command then fails. Turning off Charge Limit, Backup Reserve or Operation Mode no longer leaves the tile off, and an Operation Mode speed that maps to no settable mode is rejected instead of being accepted and ignored.
- Updated dependencies [d2263b2]
- Updated dependencies [d321ce1]
- Updated dependencies [19832b3]
  - @teslemetry/api@0.12.1

## 1.2.2

### Patch Changes

- 4f09d2f: Set the Brightness characteristic's min/max/step on the charge-limit control to 50-100 (step 1), matching the telemetry clamp already applied to `ChargeLimitSoc` readings, so HomeKit itself rejects a client write outside the vehicle's supported charge-limit range instead of forwarding it to the API.
- 2faedf7: Retry a transient `createProducts()` failure during startup discovery with capped exponential backoff instead of failing discovery outright, and evict any cached accessory for a product no longer returned by the account or newly added to the ignore list, destroying its services (and their SSE listeners) before unregistering it.
- 6e7431f: Close two gaps left by the terminal stream health fault propagation: PresenceService's occupancy sensors now fault on a terminal stream failure and clear again once their signal reports a fresh value, and WallConnectorService's per-DIN sensors restored from Homebridge's accessory cache (before any `live_status` has arrived this run) are now hydrated and fault-checked immediately instead of being invisible to `setStreamFault()` until their first reading.
- 52abef2: Remove the unearned "verified-by-homebridge" badge from the README (the plugin is not yet on the official verified-plugins list) and correct the energy site description: `live_status` (power flow, etc.) is delivered via real-time SSE streaming, not periodic polling — only `site_info` (backup reserve, operation mode, etc.) is polled.
- 6056af9: Handle `stream_error` and terminal `auth_failure` from the account stream: a stream disconnect no longer logs a blanket "will attempt to reconnect" (it may be terminal), and two consecutive auth failures now mark every contact sensor that supports a HomeKit fault state (doors, TPMS, grid outage, storm watch active) as faulted instead of leaving them on their last cached value forever. A later reconnect clears the fault. See the README's Streaming Connection Issues section for recovery steps.
- Updated dependencies [e15de8e]
  - @teslemetry/api@0.12.0

## 1.2.1

### Patch Changes

- Updated dependencies [57d1415]
  - @teslemetry/api@0.11.3

## 1.2.0

### Minor Changes

- 2c6a035: Add the HomeKit-native "safety, presence, and energy continuity" capability tranche:

  - Vehicle home/work OccupancySensor presence (favourite location opt-in via `enableFavoritePresence`), created only once a field actually reports a value and debounced against geofence-boundary flicker.
  - TPMS warning contact sensors: one aggregate critical-warning sensor plus four per-wheel soft-warning sensors, preserving "unknown" via `StatusFault` rather than defaulting a missing reading to safe.
  - Grid outage and active Storm Watch contact sensors driven by `live_status`, distinct from the existing Storm Watch settings switch.
  - Wall Connector fault and vehicle-connected contact sensors per Wall Connector DIN.

  No power/pressure/coordinate numerics are exposed anywhere in this tranche - only standard HomeKit services and semantic booleans.

### Patch Changes

- b5c8b63: Add Cybercab ("A") to VIN-based model detection: `useTeslaModel` now decodes the 4th VIN character "A" to "Cybercab", and the Homebridge information service's model-name extraction recognizes "Cybercab" in the vehicle name.
- Updated dependencies [b5c8b63]
- Updated dependencies [0be2d1b]
- Updated dependencies [f17e85c]
  - @teslemetry/api@0.11.2

## 1.1.1

### Patch Changes

- Updated dependencies [c170974]
  - @teslemetry/api@0.11.1

## 1.1.0

### Minor Changes

- 387add0: Add HomeKit accessories for two of the four telemetry signals selected in the 2026-07-29 field-parity audit that have a clean HomeKit concept: a `WindowCovering` for the Cybertruck's tonneau cover (`TonneauOpenPercent`/`closure({ tonneau })`, `TargetPosition` restricted to 0/100 since the vehicle command is open/close only), and a read-only `ContactSensor` for `RearDefrostEnabled` (no rear-specific command exists, so it's display-only rather than a fake-writable `Switch`). The tonneau service is gated to Cybertruck vehicles via `@teslemetry/api`'s newly-exported `useTeslaModel(vin)` helper. The other two selected signals - the FSD mileage counters (`MilesSinceReset`, `SelfDrivingMilesSinceReset`) and `LifetimeEnergyGainedRegen` - have no stock HomeKit characteristic for arbitrary distance or energy values, so they're intentionally left unmapped rather than forced onto an unrelated sensor type.

### Patch Changes

- b65ff34: `DoorService` now gates its frunk/trunk contact sensors on the vehicle metadata's `config.can_actuate_trunks` instead of registering them unconditionally - vehicles with manual latch-only frunk/trunk hardware no longer get contact sensors for hardware they don't have. The VIN alone can't distinguish powered from latch-only hardware within a model line, but the metadata surface can.
- dc644ce: Climate accessory now uses `HvacPower` (the vehicle's actual system power state) instead of `HvacACEnabled` to determine HomeKit's `CurrentHeatingCoolingState`. Previously the accessory reported the climate system OFF whenever the AC compressor wasn't running, even while heating was active. `HvacACEnabled` is now only used to distinguish HEAT from COOL once `HvacPower` reports the system on.
- Updated dependencies [288440b]
- Updated dependencies [7265d49]
- Updated dependencies [387add0]
- Updated dependencies [4b5cf92]
  - @teslemetry/api@0.11.0

## 1.0.1

### Patch Changes

- 7795040: Energy site accessories now consume `live_status` from the account stream instead of REST-polling it, matching the vehicle streaming path. An initial REST read still seeds deterministic startup values, and the persistent stream listener picks up the SDK's cache replay on reconnect. `site_info` stays REST-driven as the primary source, with stream events opportunistically merged in between polls.
- Updated dependencies [9cd3c30]
- Updated dependencies [dba83c5]
- Updated dependencies [1908085]
  - @teslemetry/api@0.10.0

## 1.0.0

### Major Changes

- 74e9990: Publish the monorepo Homebridge plugin under the same npm name as the legacy `homebridge-teslemetry` package, superseding it with a major version (1.0.0 over legacy 0.4.x). This is a hard cut, not a parallel release - there is no dual-maintenance and no rename; going forward `homebridge-teslemetry` on npm is this package.

  **Breaking: the HomeKit service set has changed.** The legacy plugin registered 14 vehicle services and 7 energy services. This package registers 11 vehicle services and 6 energy services, and is subType-aware for services that previously collided under a shared HomeKit service type (e.g. `LockService`/`ChargePortService` both used `Service.LockMechanism`; several switches shared `Service.Switch`). Existing users upgrading from the legacy package should expect some HomeKit accessories/tiles to disappear, merge, or need re-pairing in the Home app after upgrade - this is expected, not a regression.

## 0.1.11

### Patch Changes

- 506071b: Fix a service-collision bug where multiple HomeKit services sharing the same service type (`Switch`: ChargeSwitch/Defrost/Sentry/Wake; `LockMechanism`: Lock/ChargePort) collapsed onto a single instance, silently breaking every write path except the last one constructed. Service lookup now matches on subType as well as type, so each service registers and responds independently.

## 0.1.10

### Patch Changes

- Updated dependencies [1445aa6]
- Updated dependencies [2d1d852]
  - @teslemetry/api@0.9.0

## 0.1.9

### Patch Changes

- Updated dependencies [a06f296]
- Updated dependencies [0a00bb9]
  - @teslemetry/api@0.8.0

## 0.1.8

### Patch Changes

- Updated dependencies [4405c76]
  - @teslemetry/api@0.7.1

## 0.1.7

### Patch Changes

- Updated dependencies [a73ad21]
- Updated dependencies [502932c]
  - @teslemetry/api@0.7.0

## 0.1.6

### Patch Changes

- Updated dependencies [0b18bc3]
- Updated dependencies [1a40778]
- Updated dependencies [a18f277]
  - @teslemetry/api@0.6.13

## 0.1.5

### Patch Changes

- Updated dependencies [54c358b]
  - @teslemetry/api@0.6.12

## 0.1.4

### Patch Changes

- Updated dependencies [8fedd76]
  - @teslemetry/api@0.6.11

## 0.1.3

### Patch Changes

- 6291669: Remove non-existent "error" event listeners from SSE stream handlers (errors result in disconnect events)
- Updated dependencies [6291669]
  - @teslemetry/api@0.6.10

## 0.1.2

### Patch Changes

- Updated dependencies [5d045ee]
  - @teslemetry/api@0.6.9

## 0.1.1

### Patch Changes

- Updated dependencies [818f55a]
- Updated dependencies [1fb55c4]
  - @teslemetry/api@0.6.8
