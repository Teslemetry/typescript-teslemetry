# @teslemetry/n8n-nodes-teslemetry

## 0.10.0

### Minor Changes

- fbecb1a: The Trigger node's Live Status event no longer starts a workflow when only the reading's `timestamp` is new, so a workflow that logs every reading gets gaps while nothing changes. The Energy node's Set Island Mode operation now fails with the reason, such as low energy, when the gateway refuses. Before, a refusal looked like success, so existing workflows may start to show errors.
- 3f7f3fb: Ask for Node.js 22 or newer, the oldest version the tests run on. On Node.js 18 or 20, installing shows an engine warning, or fails where engine checks are strict.

## 0.9.0

### Minor Changes

- d1937e2: The Vehicle node gains Display, Light, Media, Power and Security resources, plus more navigation, closure, climate and charging operations: light shows, the lightbar, powershare, Cybertruck outlets, valet mode, PIN to Drive, parental controls and others. The Energy node gains Backup Event and Gateway resources, gateway power limits, the time-of-use tariff and site programs.

### Patch Changes

- 261699f: The Vehicle, Energy and Trigger nodes now check VINs and site numbers. A VIN must be exactly 17 letters and digits and an energy site must be a whole number; anything else stops with an error that says so.
- 625e281: The Trigger node starts a workflow only when a vehicle value really changes. Before, a value received again unchanged started it too, such as about every 90 seconds while a vehicle slept, so a workflow that relied on those repeats no longer gets them. The Energy node's Set Gateway Power Limits operation now fails when the gateway did not apply the limits, which looked like success before.

## 0.8.0

### Minor Changes

- e7139bb: The Energy node has a Set Island Mode operation that takes a Powerwall off-grid or reconnects it to the grid. Going off-grid runs the home from the battery until you reconnect. It lists only sites with Teslemetry's key verified on the gateway.

## 0.7.0

### Minor Changes

- 3b688e4: Add the Dispatch Battery Power and Resume Battery Operation operations to the Teslemetry Energy node, to charge or discharge a Powerwall at a set power for a set time and to end that early.

## 0.6.1

### Patch Changes

- 3d79f6a: Send an `X-Client` header with the package name and version on every Teslemetry API request.

## 0.6.0

### Minor Changes

- a3602aa: Rebuild the nodes on n8n's own HTTP helper so the package passes n8n's verification scanner. The package no longer bundles `@teslemetry/api`.

  - **Teslemetry Vehicle** and **Teslemetry Energy** now group their operations by resource. Operation values are unchanged, so saved workflows keep running; the editor may ask you to pick the resource again for an operation outside the default resource.
  - **Teslemetry Trigger** is now a polling trigger. Vehicle events read the cached telemetry (no credits, never wakes the car); energy events read `live_status`/`site_info`. A VIN or site is now required, and the stream-only events Credits, Config and Energy Totals are gone.

## 0.5.1

### Patch Changes

- 8495acb: The Teslemetry API credential now tests the access token against `/api/test` when saved, so a mistyped token is reported straight away. The credential's documentation link and the README's API reference link now point to `https://teslemetry.com/docs`; the old hosts did not resolve.
- 66d3f69: Relicense the package from Apache-2.0 to MIT, which n8n requires for community node verification. Ships a `LICENSE` file with the MIT text.

## 0.5.0

### Minor Changes

- 7ad7e72: Make the package installable in n8n, and make failures visible.

  - **Loading.** Every earlier version listed a single bundle in its manifest, and n8n (which takes each class name from its file name) loaded no nodes and no credential from it. The package now builds one file per node and credential, so it installs from Community Nodes and shows Teslemetry Vehicle, Teslemetry Energy, Teslemetry Trigger and the Teslemetry API credential. It also declares `n8nNodesApiVersion` and the `n8n-workflow` peer dependency, ships a LICENSE file, and the Vehicle node has an icon instead of a question mark.
  - **Errors.** A failed Teslemetry request now shows the API's own message (for example "Active subscription required") with its HTTP status, in the node's error, in the error item when Continue On Fail is on, and in the vehicle, site and field dropdowns. Previously the error was blank. A command the API answers with `result: false` now fails with its reason instead of passing as a success, unless the reason is `already_set`, `not_charging` or `requested`.
  - **Trigger.** The Trigger node checks the token and subscription before it opens the stream, so a wrong or revoked token or a lapsed subscription fails activation with a message instead of putting n8n into a reactivation loop. A subscription that lapses later is reported once, and a rate-limited stream is logged once while it keeps retrying.
  - **Logging.** SDK log lines go through n8n's logger at debug level instead of being written to the process output, and one SDK client is built per execution rather than per item.

  Also picks up the bundled SDK's stream reconnect fix: the backoff resets as soon as any traffic arrives on the stream.

## 0.4.1

### Patch Changes

- bd225a7: Add regression coverage for the Vehicle and Energy nodes' operation dispatch (endpoint and argument shape for every switch-case), Continue On Fail behavior, and the Trigger node's VIN/site filtering and signal-field validation. No product code changes.
- 36afaac: Surface a terminal Teslemetry stream auth failure on the Trigger node as a workflow-visible error instead of leaving the trigger apparently active but silently producing no more items. Stream health handlers are now registered before the stream connects, and `closeFunction` cleanup is idempotent.

## 0.4.0

### Minor Changes

- 1198995: Add climate/seat automation, closure and window control, charging schedule, software update, and volume operations to the Vehicle node, and add Energy Site event support (live status, site info, tariff content, energy totals) to the Trigger node, bringing capability coverage in line with the Homey integration's capability-expansion campaign.

## 0.3.0

### Minor Changes

- 0f960f6: Add a "Get Tariff" operation to the Teslemetry Energy node, surfacing the SDK's `getTariff()` read (time-of-use rate schedule) in workflows.

## 0.2.2

### Patch Changes

- 0a00bb9: Fix the VIN, energy site, and signal field dropdowns (`loadOptions`) throwing `TypeError: ... is not a function` instead of populating, because they called nonexistent `TeslemetryApi` methods (`.vehicles()`, `.products()`, `.fields()` instead of `.getVehicles()`, `.getProducts()`, `.getFields()`).

## 0.2.1

### Patch Changes

- 6291669: Update SSE event handling to use standard EventEmitter pattern:
  - Replace `onData()`, `onState()`, etc. with `on("data")`, `on("state")` pattern
  - Use new `on("all")` event for subscribing to all events
  - Add VIN filtering in event callbacks

## 0.2.0

### Minor Changes

- e0978a1: Uplift n8n integration to feature-complete status, ready for publishing

  **New Features:**

  - Added "errors" event type to Teslemetry Trigger node for monitoring vehicle error events

  **Improvements:**

  - Enhanced package.json with better metadata, author info, and keywords (including n8n-community-node-package)
  - Added node engine requirement (>=18.0.0)
  - Comprehensive README update with:
    - Installation instructions from npm
    - Usage examples and workflow scenarios
    - Better documentation of all node types and operations
    - Links to resources and support

  **Status:**

  - Feature parity with Node-RED integration achieved
  - All vehicle operations (22/22) implemented
  - All energy operations (7/7) implemented
  - All event types (9/9) including the newly added "errors" type
  - Ready for publishing to npm registry
