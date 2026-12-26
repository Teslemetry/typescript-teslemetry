import { test } from "node:test";
import assert from "node:assert/strict";
import { TeslemetryTrigger } from "../nodes/TeslemetryTrigger/TeslemetryTrigger.node.js";
import { apiError, fakeHelpers, fakeNode, withMockedFetch } from "./testHelpers.js";

const VIN = "5YJSA1E14FF000000";
const SITE_ID = 123;

/** Minimal IPollFunctions stand-in; `staticData` persists across polls like n8n's node static data. */
function fakePollContext(params: Record<string, unknown>, mode = "trigger", staticData: Record<string, unknown> = {}) {
  const context = {
    getNodeParameter: (name: string, fallback?: unknown) => (name in params ? params[name] : fallback),
    getNode: () => fakeNode,
    getMode: () => mode,
    getWorkflowStaticData: () => staticData,
    helpers: fakeHelpers,
  };
  return { context: context as never, staticData };
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

/** Answers each request with the next body and records the requests. */
function server(...bodies: unknown[]) {
  const requests: URL[] = [];
  const handler = (request: Request) => {
    requests.push(new URL(request.url));
    return json(bodies[Math.min(requests.length, bodies.length) - 1]);
  };
  return { handler, requests };
}

const leaf = (value: unknown, createdAt = "2026-10-22T00:00:00Z") => ({ value, createdAt });

/** Polls once per body against one persisted static data, returning each poll's items. */
async function pollEach(params: Record<string, unknown>, ...bodies: unknown[]) {
  const { handler, requests } = server(...bodies);
  const { context } = fakePollContext(params);
  const node = new TeslemetryTrigger();
  const results = [];
  for (let i = 0; i < bodies.length; i++) {
    const result = await withMockedFetch(handler, () => node.poll.call(context));
    results.push(result ? result[0].map((item: { json: unknown }) => item.json) : null);
  }
  return { results, requests };
}

test("TeslemetryTrigger records a baseline on the first poll and then emits only changed fields", async () => {
  const snapshot = (soc: number) => ({
    response: { vin: VIN, state: leaf("online"), data: { BatteryLevel: leaf(soc), Locked: leaf(true) } },
  });
  const { results, requests } = await pollEach({ resource: "vehicle", vin: VIN, event: "data" }, snapshot(80), snapshot(80), snapshot(81));

  assert.equal(requests[0].pathname, `/api/1/vehicles/${VIN}/telemetry`);
  assert.equal(requests[0].searchParams.get("topics"), "data");
  assert.deepEqual(results, [null, null, [{ vin: VIN, topic: "data", data: { BatteryLevel: leaf(81) } }]]);
});

test("TeslemetryTrigger Any Change reads the full snapshot and emits one item per changed topic", async () => {
  const { results, requests } = await pollEach(
    { resource: "vehicle", vin: VIN, event: "all" },
    { response: { state: leaf("asleep"), data: { Locked: leaf(true) }, alerts: null } },
    { response: { state: leaf("online"), data: { Locked: leaf(false) }, alerts: null } },
  );

  assert.equal(requests[0].search, "");
  assert.deepEqual(results[1], [
    { vin: VIN, topic: "data", data: { Locked: leaf(false) } },
    { vin: VIN, topic: "state", state: leaf("online") },
  ]);
});

test("TeslemetryTrigger Signal reads one field and emits its value", async () => {
  const { results, requests } = await pollEach(
    { resource: "vehicle", vin: VIN, event: "signal", field: "BatteryLevel" },
    { response: { data: { BatteryLevel: leaf(50, "t1") } } },
    { response: { data: { BatteryLevel: leaf(51, "t2") } } },
  );

  assert.equal(requests[0].searchParams.get("fields"), "BatteryLevel");
  assert.deepEqual(results[1], [{ vin: VIN, topic: "signal", field: "BatteryLevel", value: 51, createdAt: "t2" }]);
});

// Source: the owner's decision that workflows start only on real changes. A
// sleeping vehicle's state is received again about every 90 seconds.
for (const c of [
  {
    params: { event: "state" },
    body: (value: string, createdAt: string) => ({ state: leaf(value, createdAt) }),
    values: ["asleep", "online"],
    item: { topic: "state", state: leaf("online", "2026-12-25T00:03:00Z") },
  },
  {
    params: { event: "signal", field: "DetailedChargeState" },
    body: (value: string, createdAt: string) => ({ data: { DetailedChargeState: leaf(value, createdAt) } }),
    values: ["DetailedChargeStateCharging", "DetailedChargeStateComplete"],
    item: {
      topic: "signal",
      field: "DetailedChargeState",
      value: "DetailedChargeStateComplete",
      createdAt: "2026-12-25T00:03:00Z",
    },
  },
  {
    params: { event: "data" },
    body: (value: string, createdAt: string) => ({ data: { Gear: leaf(value, createdAt) } }),
    values: ["ShiftStateP", "ShiftStateD"],
    item: { topic: "data", data: { Gear: leaf("ShiftStateD", "2026-12-25T00:03:00Z") } },
  },
]) {
  test(`TeslemetryTrigger ${c.params.event} ignores a value received again unchanged`, async () => {
    const [before, after] = c.values;
    const { results } = await pollEach(
      { resource: "vehicle", vin: VIN, ...c.params },
      { response: c.body(before, "2026-12-25T00:00:00Z") },
      { response: c.body(before, "2026-12-25T00:01:30Z") },
      { response: c.body(after, "2026-12-25T00:03:00Z") },
    );

    assert.deepEqual(results, [null, null, [{ vin: VIN, ...c.item }]]);
  });
}

// Source: the owner's decision that an update must not start every workflow.
test("TeslemetryTrigger reads a baseline saved with createdAt without starting the workflow", async () => {
  const staticData = {
    subject: `vehicle:${VIN}:all:`,
    seen: {
      state: '{"value":"asleep","createdAt":"2026-12-25T00:00:00.000Z"}',
      "data.BatteryLevel": '{"value":78.687,"createdAt":"2026-12-25T00:00:00.000Z","unit":"%"}',
      "data.Locked": '{"value":true,"createdAt":"2026-12-25T00:00:00.000Z"}',
      alerts: "null",
    },
  };
  const snapshot = (soc: number, createdAt: string) => ({
    response: {
      state: leaf("asleep", createdAt),
      data: { BatteryLevel: { ...leaf(soc, createdAt), unit: "%" }, Locked: leaf(true, createdAt) },
      alerts: null,
    },
  });
  const { handler } = server(snapshot(78.687, "2026-12-25T00:01:30.000Z"), snapshot(79.026, "2026-12-25T00:03:00.000Z"));
  const { context } = fakePollContext({ resource: "vehicle", vin: VIN, event: "all" }, "trigger", staticData);
  const node = new TeslemetryTrigger();

  assert.equal(await withMockedFetch(handler, () => node.poll.call(context)), null);
  const result = await withMockedFetch(handler, () => node.poll.call(context));

  assert.deepEqual(result?.[0].map((item: { json: unknown }) => item.json), [
    {
      vin: VIN,
      topic: "data",
      data: { BatteryLevel: { value: 79.026, createdAt: "2026-12-25T00:03:00.000Z", unit: "%" } },
    },
  ]);
});

// Source: the owner's decision that workflows start only on real changes. Tesla
// stamps every section of the document again on each read.
for (const event of ["vehicle_data", "all"]) {
  test(`TeslemetryTrigger ${event} ignores a vehicle data document whose times alone are new`, async () => {
    const leafAt = (ms: number, level: number) =>
      leaf(
        {
          state: "online",
          charge_state: { battery_level: level, timestamp: ms },
          drive_state: { latitude: -27.82, longitude: 153.33, gps_as_of: Math.floor(ms / 1000), timestamp: ms },
          vehicle_state: { locked: true, timestamp: ms },
        },
        new Date(ms).toISOString(),
      );
    const start = 1798156800000;
    const params = { resource: "vehicle", vin: VIN, event };
    // The baseline an earlier version saved holds every time.
    const staticData = {
      subject: `vehicle:${VIN}:${event}:`,
      seen: { vehicle_data: JSON.stringify(leafAt(start, 80)) },
    };
    const { handler } = server(
      { response: { vehicle_data: leafAt(start + 90_000, 80) } },
      { response: { vehicle_data: leafAt(start + 180_000, 80) } },
      { response: { vehicle_data: leafAt(start + 270_000, 81) } },
    );
    const { context } = fakePollContext(params, "trigger", staticData);
    const poll = () => withMockedFetch(handler, () => new TeslemetryTrigger().poll.call(context));

    assert.equal(await poll(), null);
    assert.equal(await poll(), null);
    assert.deepEqual((await poll())?.[0].map((item: { json: unknown }) => item.json), [
      { vin: VIN, topic: "vehicle_data", vehicle_data: leafAt(start + 270_000, 81) },
    ]);
  });
}

// Source: the owner's decision that workflows start only on real changes. An
// alert raised again is a real new event.
test("TeslemetryTrigger alerts starts when the same alert is raised again", async () => {
  const alerts = (startedAt: string) =>
    leaf([{ name: "VCFRONT_a192_v12BatteryLow", startedAt, audiences: ["customer"] }], startedAt);
  const { results } = await pollEach(
    { resource: "vehicle", vin: VIN, event: "alerts" },
    { response: { alerts: alerts("2026-12-24T00:00:00Z") } },
    { response: { alerts: alerts("2026-12-25T00:00:00Z") } },
  );

  assert.deepEqual(results[1], [{ vin: VIN, topic: "alerts", alerts: alerts("2026-12-25T00:00:00Z") }]);
});

test("TeslemetryTrigger Signal requires a VIN and a field", async () => {
  const node = new TeslemetryTrigger();
  await assert.rejects(
    () => node.poll.call(fakePollContext({ resource: "vehicle", vin: "", event: "signal", field: "Soc" }).context),
    /Choose the vehicle to watch/,
  );
  await assert.rejects(
    () => node.poll.call(fakePollContext({ resource: "vehicle", vin: VIN, event: "signal" }).context),
    /Choose the field to watch/,
  );
});

test("TeslemetryTrigger starts a new baseline when the watched vehicle changes", async () => {
  const { handler } = server({ response: { data: { Locked: leaf(true) } } }, { response: { data: { Locked: leaf(false) } } });
  const staticData = {};
  const node = new TeslemetryTrigger();

  await withMockedFetch(handler, () =>
    node.poll.call(fakePollContext({ resource: "vehicle", vin: VIN, event: "data" }, "trigger", staticData).context),
  );
  const result = await withMockedFetch(handler, () =>
    node.poll.call(fakePollContext({ resource: "vehicle", vin: "5YJ3E1EA7KF000000", event: "data" }, "trigger", staticData).context),
  );

  assert.equal(result, null);
});

test("TeslemetryTrigger shows the current values on a manual run without moving the baseline", async () => {
  const { handler } = server({ response: { state: leaf("online") } });
  const { context, staticData } = fakePollContext({ resource: "vehicle", vin: VIN, event: "state" }, "manual");

  const result = await withMockedFetch(handler, () => new TeslemetryTrigger().poll.call(context));

  assert.deepEqual(result?.[0].map((item: { json: unknown }) => item.json), [{ vin: VIN, topic: "state", state: leaf("online") }]);
  assert.deepEqual(staticData, {});
});

test("TeslemetryTrigger energy Live Status emits the site's status when it changes", async () => {
  const { results, requests } = await pollEach(
    { resource: "energySite", siteId: SITE_ID, event: "live_status" },
    { response: { solar_power: 100, timestamp: "t1" } },
    { response: { solar_power: 200, timestamp: "t2" } },
  );

  assert.equal(requests[0].pathname, `/api/1/energy_sites/${SITE_ID}/live_status`);
  assert.deepEqual(results[1], [{ site_id: SITE_ID, solar_power: 200, timestamp: "t2" }]);
});

// Source: the owner's decision that a new time alone starts nothing, while any
// other difference does.
test("TeslemetryTrigger energy Live Status ignores a reading whose time alone is new", async () => {
  const reading = (timestamp: string, load_power = 1210) => ({
    solar_power: 0,
    percentage_charged: 64.2,
    battery_power: 1200,
    load_power,
    grid_status: "Active",
    grid_power: 10,
    island_status: "on_grid",
    storm_mode_active: false,
    timestamp,
  });
  // The baseline an earlier version saved holds the time.
  const staticData = {
    subject: `site:${SITE_ID}:live_status`,
    seen: { live_status: JSON.stringify(reading("2026-12-25T00:00:00Z")) },
  };
  const { handler } = server(
    { response: reading("2026-12-25T00:00:30Z") },
    { response: reading("2026-12-25T00:01:00Z") },
    { response: reading("2026-12-25T00:01:30Z", 1211) },
  );
  const { context } = fakePollContext(
    { resource: "energySite", siteId: SITE_ID, event: "live_status" },
    "trigger",
    staticData,
  );
  const poll = () => withMockedFetch(handler, () => new TeslemetryTrigger().poll.call(context));

  assert.equal(await poll(), null);
  assert.equal(await poll(), null);
  assert.deepEqual((await poll())?.[0].map((item: { json: unknown }) => item.json), [
    { site_id: SITE_ID, ...reading("2026-12-25T00:01:30Z", 1211) },
  ]);
});

test("TeslemetryTrigger energy Tariff Content reports a removed tariff (null) as a change", async () => {
  const { results, requests } = await pollEach(
    { resource: "energySite", siteId: SITE_ID, event: "tariff_content_v2" },
    { response: { tariff_content_v2: { name: "TOU" } } },
    { response: { tariff_content_v2: null } },
    { response: {} },
  );

  assert.equal(requests[0].pathname, `/api/1/energy_sites/${SITE_ID}/site_info`);
  assert.deepEqual(results.slice(1), [[{ site_id: SITE_ID, tariff_content_v2: null }], null]);
});

test("TeslemetryTrigger fails the poll with the api's text and no credential", async () => {
  const { context } = fakePollContext({ resource: "vehicle", vin: VIN, event: "all" });

  await assert.rejects(
    () =>
      withMockedFetch(
        () => apiError(402, "subscription_required", "Active subscription required"),
        () => new TeslemetryTrigger().poll.call(context),
      ),
    (error: Error & { httpCode?: string }) => {
      assert.equal(error.name, "NodeApiError");
      assert.equal(error.message, "Active subscription required");
      assert.equal(error.httpCode, "402");
      assert.ok(!JSON.stringify(error).includes("Bearer"));
      return true;
    },
  );
});

test("TeslemetryTrigger accepts only 17 letters and digits as a VIN and a whole number as a site", async () => {
  const { handler, requests } = server({ response: {} });
  const poll = (params: Record<string, unknown>) =>
    withMockedFetch(handler, () => new TeslemetryTrigger().poll.call(fakePollContext(params).context));

  await assert.rejects(
    () => poll({ resource: "vehicle", vin: "5YJSA1E14FF-00000", event: "state" }),
    /The VIN must be exactly 17 letters and digits/,
  );
  await assert.rejects(
    () => poll({ resource: "energySite", siteId: "12-3", event: "live_status" }),
    /The energy site must be a whole number/,
  );
  assert.equal(requests.length, 0);
});
