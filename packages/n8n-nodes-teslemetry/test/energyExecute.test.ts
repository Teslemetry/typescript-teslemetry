import { test } from "node:test";
import assert from "node:assert/strict";
import { TeslemetryEnergy } from "../nodes/TeslemetryEnergy/TeslemetryEnergy.node.js";
import {
  API_FAILURES,
  assertApiFailure,
  withMockedFetch,
  captureRequest,
  editorParameters,
  fakeExecuteContext,
} from "./testHelpers.js";

const SITE_ID = 123;

type Case = {
  operation: string;
  params?: Record<string, unknown>;
  path: string;
  method: "GET" | "POST";
  body?: Record<string, unknown> | null;
};

const CASES: Case[] = [
  { operation: "getLiveStatus", path: "live_status", method: "GET", body: null },
  { operation: "getSiteInfo", path: "site_info", method: "GET", body: null },
  // getTariff has no dedicated endpoint - it reads from getSiteInfo().
  { operation: "getTariff", path: "site_info", method: "GET", body: null },
  {
    operation: "setBackupReserve",
    params: { backup_reserve_percent: 30 },
    path: "backup",
    method: "POST",
    body: { backup_reserve_percent: 30 },
  },
  {
    operation: "setOperationMode",
    params: { default_real_mode: "self_consumption" },
    path: "operation",
    method: "POST",
    body: { default_real_mode: "self_consumption" },
  },
  {
    operation: "setStormMode",
    params: { enabled: true },
    path: "storm_mode",
    method: "POST",
    body: { enabled: true },
  },
  {
    operation: "gridImportExport",
    params: {
      customer_preferred_export_rule: "pv_only",
      disallow_charge_from_grid_with_solar_installed: true,
    },
    path: "grid_import_export",
    method: "POST",
    body: {
      customer_preferred_export_rule: "pv_only",
      disallow_charge_from_grid_with_solar_installed: true,
    },
  },
  {
    operation: "setOffGridVehicleChargingReserve",
    params: { off_grid_vehicle_charging_reserve_percent: 25 },
    path: "off_grid_vehicle_charging_reserve",
    method: "POST",
    body: { off_grid_vehicle_charging_reserve_percent: 25 },
  },
  {
    operation: "dispatchBatteryPower",
    params: { power_watts: -5000, duration_seconds: 900 },
    path: "command/dispatch_battery_power",
    method: "POST",
    body: { power_watts: -5000, duration_seconds: 900 },
  },
  { operation: "resumeBatteryOperation", path: "command/resume_battery_operation", method: "POST", body: null },
  {
    operation: "setIslandMode",
    params: { island_mode: 6 },
    path: "command/set_island_mode",
    method: "POST",
    body: { mode: 6, force: true },
  },
  {
    operation: "setIslandMode",
    params: { island_mode: 1 },
    path: "command/set_island_mode",
    method: "POST",
    body: { mode: 1 },
  },
  { operation: "getPrograms", path: "programs", method: "GET", body: null },
  {
    operation: "getAuthorizedClients",
    path: "command/authorized_clients",
    method: "GET",
    body: null,
  },
  { operation: "getBackupEvents", path: "command/backup_events", method: "GET", body: null },
  { operation: "getCellularInfo", path: "command/cellular_info", method: "GET", body: null },
  { operation: "checkForUpdate", path: "command/check_for_update", method: "GET", body: null },
  {
    operation: "checkForUpdateUrgency",
    path: "command/check_for_update_urgency",
    method: "GET",
    body: null,
  },
  { operation: "checkInternet", path: "command/check_internet", method: "GET", body: null },
  { operation: "getConfig", path: "command/config", method: "GET", body: null },
  { operation: "getConfigJson", path: "command/config_json", method: "GET", body: null },
  { operation: "getDeviceCert", path: "command/device_cert", method: "GET", body: null },
  {
    operation: "getNetworkingStatus",
    path: "command/networking_status",
    method: "GET",
    body: null,
  },
  {
    operation: "getSignedCommandsPublicKey",
    path: "command/signed_commands_public_key",
    method: "GET",
    body: null,
  },
  { operation: "getSystemInfo", path: "command/system_info", method: "GET", body: null },
  { operation: "scanWifi", path: "command/wifi_scan", method: "GET", body: null },
  {
    operation: "scheduleBackupEvent",
    params: { backup_duration_seconds: 7200, backup_options: { start_time: "2026-12-31T18:00:00Z", priority: 1 } },
    path: "command/schedule_backup_event",
    method: "POST",
    body: { scheduling_info: { start_time: "2026-12-31T18:00:00Z", duration_seconds: 7200, priority: 1 } },
  },
  {
    operation: "scheduleBackupEvent",
    params: { backup_duration_seconds: 7200, backup_options: { start_time: "" } },
    path: "command/schedule_backup_event",
    method: "POST",
    body: { scheduling_info: { duration_seconds: 7200 } },
  },
  {
    operation: "cancelBackupEvent",
    path: "command/cancel_backup_event",
    method: "POST",
    body: null,
  },
  {
    operation: "setConfigJson",
    params: { power_limits: { min_site_meter_power_ac: -5, on_grid_solar_curtailment_enabled: false } },
    path: "command/config_json",
    method: "POST",
    body: { min_site_meter_power_ac: -5, on_grid_solar_curtailment_enabled: false },
  },
  {
    operation: "setTimeOfUseSettings",
    params: { tariff_content_v2: "{\"code\":\"EV2A\",\"currency\":\"USD\"}" },
    path: "time_of_use_settings",
    method: "POST",
    body: { tou_settings: { tariff_content_v2: { code: "EV2A", currency: "USD" } } },
  },
];

for (const c of CASES) {
  test(`TeslemetryEnergy.execute dispatches ${c.operation} to the correct endpoint and argument shape`, async () => {
    const { handler, getRequest } = captureRequest({
      response: { tariff_id: "t1", tariff_content: {}, tariff_content_v2: {} },
    });
    const node = new TeslemetryEnergy();
    const context = fakeExecuteContext([editorParameters(node, c.operation, { siteId: SITE_ID, ...c.params })]);

    const result = await withMockedFetch(handler, () => node.execute.call(context));

    const request = getRequest();
    assert.ok(request, "expected a request to be sent");
    assert.equal(request!.method, c.method);
    assert.ok(
      new URL(request!.url).pathname.endsWith(`/api/1/energy_sites/${SITE_ID}/${c.path}`),
      `expected path ending in ${c.path}, got ${new URL(request!.url).pathname}`,
    );

    const sentBody = await request!.text();
    assert.deepEqual(sentBody ? JSON.parse(sentBody) : null, c.body ?? null);

    assert.equal(result[0].length, 1);
  });
}

test("TeslemetryEnergy.execute getTariff shapes the result as { response: {...} }", async () => {
  const { handler } = captureRequest({
    response: {
      tariff_id: "t1",
      tariff_content: { foo: 1 },
      tariff_content_v2: { bar: 2 },
      unrelated_field: "should not leak in",
    },
  });
  const node = new TeslemetryEnergy();
  const context = fakeExecuteContext([{ operation: "getTariff", siteId: SITE_ID }]);

  const result = await withMockedFetch(handler, () => node.execute.call(context));

  assert.deepEqual(result[0][0].json, {
    response: {
      tariff_id: "t1",
      tariff_content: { foo: 1 },
      tariff_content_v2: { bar: 2 },
    },
  });
});

test("TeslemetryEnergy.execute throws on failure when Continue On Fail is disabled", async () => {
  const node = new TeslemetryEnergy();
  const context = fakeExecuteContext([{ operation: "getLiveStatus", siteId: SITE_ID }], false);

  await assert.rejects(() =>
    withMockedFetch(
      () => new Response(null, { status: 500, statusText: "Server Error" }),
      () => node.execute.call(context),
    ),
  );
});

test("TeslemetryEnergy.execute returns an error item per failed item when Continue On Fail is enabled", async () => {
  const node = new TeslemetryEnergy();
  const context = fakeExecuteContext(
    [
      { operation: "getLiveStatus", siteId: SITE_ID },
      { operation: "setStormMode", siteId: SITE_ID, enabled: false },
    ],
    true,
  );

  let call = 0;
  const result = await withMockedFetch(
    () => {
      call += 1;
      if (call === 1) {
        return new Response(null, { status: 500, statusText: "Server Error" });
      }
      return new Response(JSON.stringify({ response: {} }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
    () => node.execute.call(context),
  );

  assert.equal(result[0].length, 2);
  assert.deepEqual(result[0][0].json, { error: "Teslemetry API request failed (HTTP 500)" });
  assert.deepEqual(result[0][1].json, { response: {} });
});

// Source: the owner's decision that an unapplied power limit must not look like success.
test("TeslemetryEnergy.execute setConfigJson fails when the gateway did not apply the limits", async () => {
  const held = { min_site_meter_power_ac: -10, max_site_meter_power_ac: 14, on_grid_solar_curtailment_enabled: true };
  const items = [{ operation: "setConfigJson", siteId: SITE_ID, power_limits: { min_site_meter_power_ac: -5 } }];
  const run = (applied: boolean, continueOnFail = false) =>
    withMockedFetch(captureRequest({ response: { ...held, applied } }).handler, () =>
      new TeslemetryEnergy().execute.call(fakeExecuteContext(items, continueOnFail)),
    );

  await assert.rejects(run(false), (error: Error & { description?: string }) => {
    assert.equal(error.message, "The gateway did not apply all of the power limits");
    assert.match(error.description ?? "", /"min_site_meter_power_ac":-10/);
    return true;
  });
  assert.deepEqual((await run(false, true))[0][0].json, { error: "The gateway did not apply all of the power limits" });
  assert.deepEqual((await run(true))[0][0].json, { response: { ...held, applied: true } });
});

// Source: the owner's decision that a refused island mode shows its reason.
for (const [answer, reason] of [
  [2, "not ready"],
  ["REJECTED_LOAD_DROP_EXPECTED", "load drop expected"],
  ["TEG_SET_ISLAND_MODE_RESULT_REJECTED_LOW_ENERGY", "low energy"],
  [5, "excessive solar"],
] as const) {
  test(`TeslemetryEnergy.execute setIslandMode fails when the gateway answers ${answer}`, async () => {
    const items = [{ operation: "setIslandMode", siteId: SITE_ID, island_mode: 6 }];
    const run = (continueOnFail: boolean) =>
      withMockedFetch(captureRequest({ response: { result: answer } }).handler, () =>
        new TeslemetryEnergy().execute.call(fakeExecuteContext(items, continueOnFail)),
      );
    const message = `The gateway refused to change the island mode: ${reason}`;

    await assert.rejects(run(false), { message });
    assert.deepEqual((await run(true))[0][0].json, { error: message });
  });
}

// Source: the owner's decision that every answer but a refusal stays a success.
for (const answer of [1, "TEG_SET_ISLAND_MODE_RESULT_ACCEPTED"]) {
  test(`TeslemetryEnergy.execute setIslandMode passes on the answer ${answer}`, async () => {
    const items = [{ operation: "setIslandMode", siteId: SITE_ID, island_mode: 1 }];
    const result = await withMockedFetch(captureRequest({ response: { result: answer } }).handler, () =>
      new TeslemetryEnergy().execute.call(fakeExecuteContext(items)),
    );

    assert.deepEqual(result[0][0].json, { response: { result: answer } });
  });
}

test("TeslemetryEnergy.execute throws for an unknown operation", async () => {
  const node = new TeslemetryEnergy();
  const context = fakeExecuteContext([{ operation: "notARealOperation", siteId: SITE_ID }]);

  await assert.rejects(() => node.execute.call(context), /Unknown operation/);
});

for (const failure of API_FAILURES) {
  test(`TeslemetryEnergy.execute shows the api's text for ${failure.name}`, async () => {
    const node = new TeslemetryEnergy();

    await assert.rejects(
      () =>
        withMockedFetch(failure.response, () =>
          node.execute.call(fakeExecuteContext([{ operation: "getLiveStatus", siteId: SITE_ID }])),
        ),
      (error) => assertApiFailure(error, failure, 0),
    );

    const result = await withMockedFetch(failure.response, () =>
      node.execute.call(fakeExecuteContext([{ operation: "getLiveStatus", siteId: SITE_ID }], true)),
    );
    assert.deepEqual(result[0][0].json, { error: failure.message });
  });
}

for (const operation of ["getLiveStatus", "getTariff"]) {
  for (const siteId of ["", "123 ", "12-3", "abc", 1.5]) {
    test(`TeslemetryEnergy.execute ${operation} accepts only a whole number as a site, not ${JSON.stringify(siteId)}`, async () => {
      const { handler, getRequest } = captureRequest();
      const context = fakeExecuteContext([{ operation, siteId }]);

      await assert.rejects(
        () => withMockedFetch(handler, () => new TeslemetryEnergy().execute.call(context)),
        /The energy site must be a whole number/,
      );
      assert.equal(getRequest(), undefined);
    });
  }
}

test("TeslemetryEnergy.execute accepts a site number given as text", async () => {
  const { handler, getRequest } = captureRequest();
  const context = fakeExecuteContext([{ operation: "getLiveStatus", siteId: String(SITE_ID) }]);

  await withMockedFetch(handler, () => new TeslemetryEnergy().execute.call(context));

  assert.equal(new URL(getRequest()!.url).pathname, "/api/1/energy_sites/123/live_status");
});
