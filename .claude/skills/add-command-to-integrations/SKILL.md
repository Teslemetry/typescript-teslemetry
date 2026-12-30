---
name: add-command-to-integrations
description: Use when a new Teslemetry vehicle or energy command must reach the integrations - offer it in Node-RED through the command catalog, add the n8n operation and, if a HomeKit control fits, wire homebridge.
---

# Add an SDK command to the integrations

Only **commands** (writes) need this. A new telemetry field needs no code: the Node-RED signal node and the n8n Trigger's Signal event read `getFields()`. Reads are already covered by `vehicleData()`/`getLiveStatus()`/`getSiteInfo()`.

1. **SDK method.** homebridge calls a method on `TeslemetryVehicleApi`/`TeslemetryEnergyApi`; if it is missing, use the `regenerate-api-client` skill. Node-RED needs only the command catalog, and n8n only the endpoint.

2. **Node-RED**: both command nodes list and run every entry of `VEHICLE_COMMANDS`/`ENERGY_COMMANDS`, with a field for each argument, read from `msg.payload` by default.
   - `pnpm --filter @teslemetry/api client` adds every new command in the public spec. Read the diff of `commands.gen.ts` and put each command not approved for the integrations in `NOT_OFFERED` in `generate-command-catalog.ts`.
   - Add a test and a `@teslemetry/node-red-contrib-teslemetry` changeset.
   - Add no `case` and no `<option>`: those hold earlier names and the reads outside the catalog. Write code only for a command the local gateway also takes (`src/localCommands.ts`), or one whose refusal comes back as a success (see `checkIslandResult()`).

3. **n8n** (`packages/n8n-nodes-teslemetry`):
   - The package does not use `@teslemetry/api` (n8n's verification forbids it); it calls the endpoint itself through `teslemetryRequest()` in `nodes/shared.ts`. Take the path and body from the command's entry in `packages/api/src/commands.gen.ts`.
   - In `nodes/TeslemetryVehicle/TeslemetryVehicle.node.ts` (energy: `nodes/TeslemetryEnergy/TeslemetryEnergy.node.ts`), add an `options` entry (`name`, `value`, `action`) to the operation list of the matching resource, keeping it alphabetical.
   - Add one property per argument, shown only for that operation with `displayOptions: { show: { operation: ['<method>'] } }`.
   - Add an `OPERATIONS` entry that builds the request (`command('<endpoint>', (param) => ({ ... }))` for `command/<endpoint>`). Read arguments with `param('<name>')`.
   - Run `pnpm --filter @teslemetry/n8n-nodes-teslemetry validate` (n8n's lint).
   - Add the operation to `README.md`.
   - Add a row (operation, params, expected path and body) to the table in `test/vehicleExecute.test.ts` (or `energyExecute.test.ts`).

4. **homebridge** (`packages/homebridge-teslemetry`): only if a HomeKit control maps onto the command with no forced meaning (on/off → Switch, percent → Lightbulb Brightness, open/close → WindowCovering or LockMechanism). If the command fits an existing service, add a `registerCharacteristicSet` handler there and call `this.command(vehicle.api.<method>(...))`. If not, use the `add-homebridge-service` skill. If nothing fits, leave homebridge unwired.

5. **Check and release.**
   ```bash
   pnpm build
   pnpm --filter node-red-contrib-teslemetry test
   pnpm --filter n8n-nodes-teslemetry test
   pnpm --filter homebridge-teslemetry test   # if touched
   pnpm -r --no-bail tsc
   pnpm lint
   pnpm changeset                             # minor bump for each package that gains a command
   ```
