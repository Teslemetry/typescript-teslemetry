import { test } from "node:test";
import assert from "node:assert/strict";
import { TeslemetryVehicle } from "../nodes/TeslemetryVehicle/TeslemetryVehicle.node.js";
import { TeslemetryEnergy } from "../nodes/TeslemetryEnergy/TeslemetryEnergy.node.js";
import { TeslemetryTrigger } from "../nodes/TeslemetryTrigger/TeslemetryTrigger.node.js";
import { API_FAILURES, assertApiFailure, fakeHelpers, fakeLogger, fakeNode, withMockedFetch } from "./testHelpers.js";

// Minimal ILoadOptionsFunctions stand-in for the loadOptions methods.
const fakeLoadOptionsContext = {
  getNode: () => fakeNode,
  logger: fakeLogger().logger,
  helpers: fakeHelpers,
  getCurrentNodeParameter: () => undefined,
} as never;

test("TeslemetryVehicle.getVins calls a real TeslemetryApi method (regression: api.vehicles() is not a function)", async () => {
  const node = new TeslemetryVehicle();
  const options = await withMockedFetch(
    () =>
      new Response(
        JSON.stringify({
          response: [{ vin: "5YJSA1E14FF000000", display_name: "My Tesla" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    () => node.methods.loadOptions.getVins.call(fakeLoadOptionsContext),
  );

  assert.deepEqual(options, [
    { name: "My Tesla (5YJSA1E14FF000000)", value: "5YJSA1E14FF000000" },
  ]);
});

test("TeslemetryEnergy.getSites calls a real TeslemetryApi method (regression: api.products() is not a function)", async () => {
  const node = new TeslemetryEnergy();
  const options = await withMockedFetch(
    () =>
      new Response(
        JSON.stringify({
          response: [
            { energy_site_id: 123, site_name: "Home", resource_type: "battery" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    () => node.methods.loadOptions.getSites.call(fakeLoadOptionsContext),
  );

  assert.deepEqual(options, [{ name: "Home (123)", value: 123 }]);
});

test("TeslemetryEnergy.getSites lists only sites with Teslemetry's key verified on the gateway for signed gateway commands", async () => {
  const node = new TeslemetryEnergy();
  // The energy commands whose documentation says they answer 409 energy_site_not_paired.
  for (const operation of [
    "cancelBackupEvent",
    "checkForUpdate",
    "checkForUpdateUrgency",
    "checkInternet",
    "dispatchBatteryPower",
    "getBackupEvents",
    "getCellularInfo",
    "getConfig",
    "getConfigJson",
    "getDeviceCert",
    "resumeBatteryOperation",
    "scanWifi",
    "scheduleBackupEvent",
    "setConfigJson",
    "setIslandMode",
  ]) {
    const context = { ...(fakeLoadOptionsContext as object), getCurrentNodeParameter: () => operation } as never;
    const options = await withMockedFetch(
      (request) =>
        new Response(
          JSON.stringify(
            new URL(request.url).pathname === "/api/metadata"
              ? { energy_sites: { "1": { paired: true }, "2": { paired: false }, "3": { paired: null } } }
              : {
                  response: [1, 2, 3, 4].map((id) => ({
                    energy_site_id: id,
                    site_name: `Site ${id}`,
                    resource_type: "battery",
                  })),
                },
          ),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      () => node.methods.loadOptions.getSites.call(context),
    );

    assert.deepEqual(options, [{ name: "Site 1 (1)", value: 1 }], operation);
  }
});

test("TeslemetryTrigger.getVins calls a real TeslemetryApi method (regression: api.vehicles() is not a function)", async () => {
  const node = new TeslemetryTrigger();
  const options = await withMockedFetch(
    () =>
      new Response(
        JSON.stringify({
          response: [{ vin: "5YJSA1E14FF000000", display_name: "My Tesla" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    () => node.methods.loadOptions.getVins.call(fakeLoadOptionsContext),
  );

  assert.deepEqual(options, [{ name: "My Tesla (5YJSA1E14FF000000)", value: "5YJSA1E14FF000000" }]);
});

test("TeslemetryTrigger.getSites calls a real TeslemetryApi method (regression: api.products() is not a function)", async () => {
  const node = new TeslemetryTrigger();
  const options = await withMockedFetch(
    () =>
      new Response(
        JSON.stringify({
          response: [
            { energy_site_id: 123, site_name: "Home", resource_type: "battery" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    () => node.methods.loadOptions.getSites.call(fakeLoadOptionsContext),
  );

  assert.deepEqual(options, [{ name: "Home (123)", value: 123 }]);
});

test("TeslemetryTrigger.getFields calls a real TeslemetryApi method (regression: api.fields() is not a function)", async () => {
  const node = new TeslemetryTrigger();
  const options = await withMockedFetch(
    () =>
      new Response(JSON.stringify({ Soc: { type: "int" }, Locked: { type: "bool" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    () => node.methods.loadOptions.getFields.call(fakeLoadOptionsContext),
  );

  assert.deepEqual(options, [
    { name: "Soc", value: "Soc" },
    { name: "Locked", value: "Locked" },
  ]);
});

const LOADERS = [
  { name: "TeslemetryVehicle.getVins", load: () => new TeslemetryVehicle().methods.loadOptions.getVins },
  { name: "TeslemetryEnergy.getSites", load: () => new TeslemetryEnergy().methods.loadOptions.getSites },
  { name: "TeslemetryTrigger.getVins", load: () => new TeslemetryTrigger().methods.loadOptions.getVins },
  { name: "TeslemetryTrigger.getSites", load: () => new TeslemetryTrigger().methods.loadOptions.getSites },
  { name: "TeslemetryTrigger.getFields", load: () => new TeslemetryTrigger().methods.loadOptions.getFields },
];

for (const loader of LOADERS) {
  for (const failure of API_FAILURES) {
    test(`${loader.name} shows the api's text for ${failure.name}`, async () => {
      await assert.rejects(
        () => withMockedFetch(failure.response, () => loader.load().call(fakeLoadOptionsContext)),
        (error) => assertApiFailure(error, failure),
      );
    });
  }
}
