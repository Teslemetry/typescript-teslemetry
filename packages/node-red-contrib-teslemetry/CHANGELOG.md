# @teslemetry/node-red-contrib-teslemetry

## 0.15.0

### Minor Changes

- cf87013: The command catalog follows the current API. In Node-RED, the `order` of `navigation_gps_request` and `navigation_sc_request` can be a number (0 to 3) or a name (`replace`, `prepend` or `append`), and the editor lists both. The `days_of_week` of `add_charge_schedule` can be a list of days or a number from 1 to 127, and a number typed as text is sent as a number.
- 7e15c4e: `setChargingAmps` takes any whole number, so chargers above 48 A and currents below 5 A work. Every vehicle and energy command now sends a number given as text, such as `"16"`, as a number, and refuses blank text, `true` and `false` where it needs a number. `setTimeOfUseSettings` leaves out a blank optional number instead of sending 0. `config_json` now raises an error when the gateway does not apply every setting. Before, that looked like success, so existing flows may start to show errors.
- 3f7f3fb: Ask for Node.js 22 or newer, the oldest version the tests run on. On Node.js 18 or 20, installing shows an engine warning, or fails where engine checks are strict.

### Patch Changes

- 60a704b: Wall Connector charging history requested without a time zone now uses the site's own time zone, and "today" is the current day at the site, so Teslemetry can answer from its cache. Before, it used the time zone of the computer making the request. The first such request reads the site info once to learn the zone. Dates and time zones you give are sent unchanged.
- 147e295: The command catalog can now describe a field that takes a number or a string: `CommandField.anyOf` lists each type with its own limits and values. In Node-RED, such a field sends `1` as a number and a name as text, offers its listed values in the editor, and refuses any other value before sending.
- c1664de: Six Cybertruck commands, for the light bar, the truck bed light and the trailer light test, are now listed in Node-RED only for a Cybertruck. `remote_seat_heater_request` also takes `seat_position` in place of `heater`, and the custom `parental_controls_enable_setting` can block the browser, theater and arcade.

## 0.14.0

### Minor Changes

- d9472bb: When a Powerwall refuses to go off-grid or reconnect to the grid through the cloud, the Energy Command node now raises an error with the reason, such as low energy, which a Catch node receives. Before, the refusal was sent on as if the command had worked, so existing flows may start to show errors.
- 584865e: A PIN or password typed into a Command node is now saved as a Node-RED credential and shown as dots, so exported flows no longer contain it. Nodes saved earlier keep working; open one, press Done and deploy to move its PIN out of the flow. A flow you import, or a node you copy, needs its PIN typed again. Flows you exported before still contain the old PIN.

### Patch Changes

- e3c4fc7: The node editors now show vehicle and energy site names, and signal field names, as plain text. A name holding HTML characters such as `<` or `&` appears exactly as typed and is never treated as part of the page.
- 7d7d54e: The stream now reconnects by itself when nothing arrives for 30 seconds, for example after a router restart. Before, a connection that went silent without closing could look connected for five minutes while no updates came. Calling `disconnect()` and then `connect()` without waiting no longer hangs the process.

## 0.13.2

### Patch Changes

- 885b4ed: The stream now resumes each region from its own position. The new `vehicle_metadata` event (`{ vehicle_metadata: { region }, vin, createdAt }`) names the region (`na` or `eu`) whose cache a vehicle's `cursor` values count, for the rest of the connection or until the next one for that vehicle. The stream keeps the last cursor of each region and sends them back on reconnect as `na_cursor` and `eu_cursor`, so vehicles streamed from the other region are no longer resent whole. `vehicle_metadata` is emitted as its own event on the stream and on the vehicle's stream. Until a server sends it, the `region` an event carries is used instead; a cursor with neither is not kept. Every connection also sends `local=false`, and a first connection sends `na_cursor=0` and `eu_cursor=0`.

## 0.13.1

### Patch Changes

- 6c70c39: Send the access token only in the `Authorization` header, never as a `?token=` query parameter, so it stays out of URLs, access logs and history. `@teslemetry/pro`'s customer token exchange and refresh no longer send `X-Library`, which the `/oauth/` CORS preflight rejects, so a browser app can exchange its code.

## 0.13.0

### Minor Changes

- 7857c49: The Vehicle Command node offers Start Manual Preconditioning and Stop Manual Preconditioning (`start_manual_preconditioning`, `stop_manual_preconditioning`) to warm the battery for fast charging (firmware 2026.44 or later). A refusal, such as `START_MANUAL_PRECON_low_battery`, fails the node with `Command refused: <reason>`.

## 0.12.0

### Minor Changes

- ddc4ae0: Add a Local Powerwall Read node that polls a Powerwall gateway on your local network and sends what it returns: live status, meters aggregates, system status, grid status, state of energy, gateway config, components, firmware or backup events.

## 0.11.0

### Minor Changes

- e0a9d23: Adds a Charge on Solar example flow under Import > Examples, and a README table that maps each earlier command name to its API route name and fields.
- 8835e41: The Energy Command node lists every Teslemetry API energy site command, with a field for each argument, and runs any of them from `msg.command` by its route name with its arguments in `msg.payload`. This adds backup events, gateway config and diagnostics. Commands that need a key the gateway trusts are offered for a site paired with Teslemetry or with a Local gateway, and backup reserve, operation mode, grid export, dispatch and island mode go to the Local gateway first. Nodes saved with an earlier command name keep working unchanged.
- 7e7b734: The Energy Command node has a Route setting: Automatic (local gateway first, then the cloud, as before), Local only (never the cloud) or Cloud only (never the local network). Existing nodes behave as Automatic.
- e7139bb: The Energy Command node can take a Powerwall off-grid and reconnect it to the grid. Going off-grid runs the home from the battery until you reconnect. Both commands go to the Local gateway first when one is set, and otherwise through the cloud for a site paired with Teslemetry.
- bbe47d8: The Vehicle Command node runs any Teslemetry API vehicle command given in `msg.command` by its route name, such as `set_charge_limit`, `closure` or `charge_on_solar`, with its arguments in `msg.payload`. Arguments are checked against the API's ranges and allowed values before sending. Existing command names and their arguments work as before.
- 8d36f7b: The Vehicle Command node lists every Teslemetry API vehicle command, grouped and with its credit cost, and shows a field for each of the selected command's arguments. A field can be a fixed value or read from `msg`, `flow`, `global`, an environment variable or JSONata, and reads `msg.payload.<field>` by default. Cybertruck-only commands are listed only for a Cybertruck. Nodes saved with an earlier command name keep working unchanged.

## 0.10.0

### Minor Changes

- 5961208: The Energy Command node has a new optional "Local gateway" field. Pick a Teslemetry Local Powerwall config node and backup reserve, operation mode, grid export, battery dispatch and resume go to the Powerwall gateway over your local network first, so they work without the internet. If the gateway does not answer, the command goes through the Teslemetry cloud instead; if the gateway answers and refuses, the node reports that error. The status under the node shows `local` or `cloud` for the path the command took. With a local gateway, dispatch and resume are signed with Node-RED's own key, so they also work for a site that is not paired with Teslemetry. Flows without a local gateway are unchanged.
- 30691de: New "Teslemetry Local Powerwall" config node, which connects Node-RED to a Powerwall gateway on your local network. Pick the energy site and press Pair: Node-RED creates its own key and registers it with the Powerwall, and you approve it once by flicking the On/Off switch on your primary Powerwall off and back on. Then enter the gateway's Wi-Fi password and press Verify. The gateway's address is filled in for you. The key and password are stored as Node-RED credentials, so they are never part of an exported flow, and "Remove key" takes the key off the gateway again.

## 0.9.1

### Patch Changes

- eb582bd: The editor's vehicle, energy site and field lists and the credentials test now require an editor login when Node-RED's admin login is enabled.

## 0.9.0

### Minor Changes

- 0ecaa77: The Energy Command node can now dispatch the Powerwall battery. "Dispatch Battery Power" runs the battery at `msg.powerWatts` (positive discharges, negative charges, up to 100000 W either way) for `msg.durationSeconds` (1 to 86400), after which it returns to normal operation by itself, and "Resume Battery Operation" ends a dispatch early. Both need the site paired with Teslemetry: they are greyed out in the editor for a site that is not paired, and the node refuses them for one with a message to verify Teslemetry's key on the gateway from the Teslemetry console.

## 0.8.1

### Patch Changes

- 3d79f6a: Send an `X-Client` header with the package name and version on every Teslemetry API request.

## 0.8.0

### Minor Changes

- 1aa2534: The vehicle command node now raises a catchable error when the vehicle refuses a command (`result: false`), naming the reason (e.g. `Command refused: could_not_wake_buses`), shows it in a red status, and no longer sends the message on its output. Refusals meaning the vehicle is already in the requested state (`already_set`, `not_charging`, `requested`) still pass through as before. **Flows that branched on `msg.payload.result` to detect a failed command should handle it with a Catch node instead.**

## 0.7.0

### Minor Changes

- d321ce1: Nodes no longer receive Teslemetry's last known values when the stream connects, unless the new "Replay last known values on connect" checkbox on the config node is ticked. The config node always asked for no replay, but a malformed stream URL meant the server never saw that and replayed anyway, so flows may have come to depend on it: after this update a node stays silent until a value next changes. Tick the new option (off by default, and off for existing config nodes) to get the replay back; replayed events carry `isCache: true` in the payload of the event nodes.

### Patch Changes

- c9e48e6: Make `msg.command`, `msg.historyType` and `msg.period` usable: the vehicle and energy command nodes gain a "From msg.command" option and the energy history node gains "From msg.historyType" / "From msg.period" options (a value selected in the node still takes precedence, and existing nodes are unchanged). Correct the editor labels, help text and README that named message properties and fields that do not exist (`msg.seat` for Set Seat Heater, `msg.percentage` for Set Backup Reserve, `msg.passenger_temp` for Set Temps, top-level arguments rather than `msg.payload`, the `VehicleSpeed`/`Odometer`/`BatteryLevel` signal names, the Signal node's non-existent `msg.field`, and the rear trunk toggle), and document the energy history and energy event nodes, raw units and `null` values.
- ea6514c: Show the API's own reason when a vehicle command, energy command or energy history request fails. The node status and the Catch node's `msg.error.message` now carry the text the API returned (for example "Insufficient credits. Balance: 0" or "vehicle unavailable") instead of a blank status and the fixed text "Teslemetry API Error", and a network failure names its cause. A failed request no longer triggers Complete nodes. Messages are no longer dropped while the account check (`/api/metadata`) is failing: the request is sent and any failure reaches Catch nodes.
- acefe95: Ship the node files as `.js` instead of `.cjs` so the nodes appear in the editor palette on Node-RED 3.x and 4.0.x. Those releases locate a node's editor file by replacing `.js` with `.html`, so the `.cjs` files left the palette empty on every Node-RED before 4.1.0 even though the package installed and its nodes ran.
- e4c11f9: Make streaming node statuses and the Node-RED log say why a stream is not connected. A refused connection now names the reason (`subscription required` for a lapsed subscription, `too many connections` for the connection cap, otherwise the HTTP status) instead of only `reconnecting (attempt N)`; `auth failed - check token` is no longer replaced by `disconnected` a moment later; a streaming node added to an already-running stream gets a status instead of a blank; and log lines such as `SSE error:` now include the reason that used to be dropped.
- 19832b3: Fix the stream reconnect loop. A connection the server ends cleanly (as it does to every open stream on shutdown) is now treated as a disconnect: `disconnect` and `stream_error` are emitted and the reconnect waits for the backoff, instead of reconnecting in a tight loop with no events. `connect` is now emitted when the server's first chunk arrives rather than before the request is sent, so a rejected or hanging attempt no longer reports a connection. The reconnect backoff is capped at 60 seconds instead of 10 minutes.
- 4284477: Fix the Wall Connector node emitting nothing when wired to the Energy Event node: it now reads the connectors from `payload.live_status.wall_connectors` (the Energy Event node's `live_status` message) as well as from `payload.wall_connectors` and a bare array. It also now sends every connector on its output; previously only the first connector of a site with several Wall Connectors was emitted.

## 0.6.0

### Minor Changes

- bfb5058: Add a "Test credentials" button to the config node's editor, backed by a new `POST /teslemetry/test-credentials` admin route, so a token can be validated before saving instead of only failing after deploy. The route distinguishes an invalid/expired token (401/403) from any other error.
- 63925cf: Add a `teslemetry-wall-connector` node that splits an Energy Site's `wall_connectors[]` array (e.g. from `teslemetry-energy-event`'s `live_status` payload) into one message per connector, keyed by DIN, with an optional DIN filter to isolate a single connector.
- e15de8e: navigationSuperchargerRequest now takes a numeric Supercharger location id and a 0-3 trip order, matching the public spec

### Patch Changes

- 7988098: Retry the config node's initial vehicle/energy-site fetch on failure instead of caching that error for the node's whole lifetime - a transient API/network blip now clears on its own, and a corrected token recovers cleanly on the next redeploy instead of leaving stale state behind.
- 5859d52: Fix vehicle-command, energy-command, and energy-history nodes staying permanently inert when constructed while the config node's initial products fetch is still failing - they now re-check that error per message instead of once at construction, so a node built during that window becomes functional as soon as the fetch recovers, with no redeploy needed.
- 20e5ec7: Reject an invalid `msg.daysOfWeek` on `addChargeSchedule`/`addPreconditionSchedule` before calling the API, instead of only checking that it's a non-empty string. Accepts `"All"`, `"Weekdays"`, or a comma separated list of day names (e.g. `"Monday,Wednesday"`).
- 3f5ff20: Document that `setTimeOfUseSettings` replaces the site's entire time-of-use schedule rather than merging with it, in the node's help text, command dropdown, and README.

## 0.5.0

### Minor Changes

- 3e1e7c9: Add media playback commands to the teslemetry-vehicle-command node: Play/Pause, Next Track, and Previous Track.
- 70f187e: Distinguish config/auth failures from ordinary reconnects on the `teslemetry-event`, `teslemetry-signal`, and `teslemetry-energy-event` nodes' status indicator, and automatically resume the stream after a bad/expired token clears - the SDK stops reconnecting on its own after repeated `auth_failure`, so previously this required a flow redeploy to recover.
- 55c75a4: Add `addChargeSchedule`/`removeChargeSchedule` and `addPreconditionSchedule`/`removePreconditionSchedule` command cases to `teslemetry-vehicle-command`, with strict parameter validation and example flows in `examples/all-features.json`.
- 2409cce: Add GPS navigation commands to the teslemetry-vehicle-command node: Navigation Request - GPS Coordinates (msg.lat, msg.lon, msg.order), Navigation Request - Supercharger (msg.id, msg.order), and Navigation Request - Waypoints (msg.waypoints), alongside the existing address/share-link Navigation Request.
- 3ae9250: Add manual seat cooling (`setSeatCooler`), preconditioning max on/off, climate keeper mode, and bioweapon defense mode on/off command cases to the Command node, wrapping the existing `@teslemetry/api` methods with matching editor dropdown options.
- 06e97a7: Add `setTimeOfUseSettings` command case to `teslemetry-energy-command`, with strict validation of the `tariffContentV2` tariff document against the SDK's `TariffContentV2` shape and an example flow.
- d32d9e5: Add Guest Mode, Valet Mode, PIN to Drive, and Speed Limit Mode commands to the vehicle command node. Password/PIN parameters are validated but never echoed into the node's error/status text on a validation failure - a bad PIN or password is redacted as `[redacted]` instead of leaking into the debug sidebar or Node-RED log.

## 0.4.0

### Minor Changes

- 116988d: Bring vehicle/energy capability parity up to the completed Homey capability-expansion campaign, expressed in this package's own idiom (raw signal/event streaming plus command nodes, rather than per-field Homey capabilities):

  - Added a `teslemetry-energy-event` node streaming real-time Energy Site `live_status`/`site_info`/`tariff_content_v2`/`energy_totals` events — energy sites previously had no push-based node, only REST polling.
  - Added vehicle commands: cabin overheat protection (on/off/fan-only, temp limit), software update schedule/cancel, scheduled charging/departure, automatic seat and steering-wheel climate, Cybertruck tonneau open/close, legacy S/X sunroof vent/close/stop, and absolute media volume.

  Raw telemetry for most of the campaign's other themes (TPMS, route/ETA, Powershare, HV battery pack diagnostics, presence, grid-outage status, and more) was already reachable via the existing `teslemetry-signal`/`teslemetry-event` nodes without any new wiring, since those expose any field from the live API field registry dynamically.

## 0.3.0

### Minor Changes

- d2907d5: Add a "Get Tariff (TOU rates)" command to the Energy Command node, surfacing the SDK's `getTariff()` read (time-of-use rate schedule) in flows.

## 0.2.1

### Patch Changes

- 6291669: Update SSE event handling to use standard EventEmitter pattern:

  - Replace `onData()`, `onState()`, etc. with `on("data")`, `on("state")` pattern
  - Use new `on("all")` event for subscribing to all events
  - Add VIN filtering in event callbacks

  Improve error handling:

  - Config node tracks errors from initial API verification (auth/subscription issues)
  - All nodes now show "Error" status with red ring when API verification fails
  - Nodes wait for API verification before attempting SSE connections
  - Clearer error messages in node logs

  Refactor shared helpers:

  - Add `getInstance()` to get and validate config instance
  - Add `hasInstanceError()` for synchronous error checking (command nodes)
  - Add `verifyInstance()` for async verification before SSE connection
  - Add `getErrorMessage()` to extract useful messages from any error type (handles hey-api response objects)

## 0.2.0

### Minor Changes

- c47e6b4: Add teslemetry-energy-history node for retrieving historical energy data

  New node supports three history types:

  - Energy History - energy measurements (solar, battery, grid) aggregated by period
  - Backup History - off-grid event history aggregated by period
  - Telemetry (Charging) - wall connector charging history

  Configurable date range with start/end dates and timezone support.

## 0.1.3

### Patch Changes

- fa21299: Enhance Node-RED integration documentation and metadata

  **Documentation Improvements:**

  - Added npm installation instructions (via npm and Palette Manager)
  - Added badges for npm version and license
  - Comprehensive README update with:
    - Features section highlighting key capabilities
    - Prerequisites section for getting started
    - Configuration guide
    - 4 usage examples with real-world scenarios
    - Complete list of available vehicle and energy commands
    - Event types documentation (including all 9 event types)
    - Resources and support links

  **Package Metadata:**

  - Enhanced description: "Node-RED nodes for controlling Tesla vehicles and energy sites via Teslemetry API"
  - Expanded keywords: Added automation, vehicle, energy, powerwall, solar, iot, smart-home

  This brings the Node-RED documentation quality to match the n8n integration improvements.

## 0.1.2

### Patch Changes

- e72beac: Improve typing and minor cleanup

## 0.1.1

### Patch Changes

- 16a577a: Improve Node-RED scorecard

## 0.1.0

### Minor Changes

- 8495521: Fully working release with 4 nodes

### Patch Changes

- 6825e08: Rename nodes
- fb5147a: Fixed VIN selector, added signal selector, and renamed vehicle to vehicle command

## 0.0.2

### Patch Changes

- Added core nodes and functionality
