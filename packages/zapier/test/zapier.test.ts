import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import nock from "nock";
import zapier, { type Bundle } from "zapier-platform-core";
import App from "../src/index.js";

const VIN = "5YJ3E1EA7KF000000";
const HOOK = "https://hooks.zapier.com/hooks/standard/1/abc/";
const authData = { access_token: "token", refresh_token: "refresh", expires_at: String(Date.now() + 3_600_000) };
const event = { event: "battery_below", vin: VIN, level: 20 };

const run = zapier.createAppTester(App);
const api = () => nock("https://api.teslemetry.com", { reqheaders: { authorization: "Bearer token" } });
const refusal = (error: string, error_description: string) => ({ response: null, error, error_description });
const bundle = (inputData: Bundle["inputData"]) => ({ authData, inputData }) as Partial<Bundle>;

const subscribe = () =>
  run(App.triggers.battery_below.operation.performSubscribe as never, {
    ...bundle({ vin: VIN, level: 20 }),
    targetUrl: HOOK,
  } as never);

before(() => nock.disableNetConnect());
after(() => nock.enableNetConnect());
afterEach(() => {
  const unsent = nock.pendingMocks();
  nock.cleanAll();
  assert.deepEqual(unsent, []);
});

test("an expired access token is refreshed, not sent", async () => {
  await assert.rejects(
    run(App.triggers.vehicle_list.operation.perform as never, {
      ...bundle({}),
      authData: { ...authData, expires_at: String(Date.now() - 1) },
    } as never),
    { name: "RefreshAuthError" },
  );

  nock("https://api.teslemetry.com")
    .post("/oauth/token", { client_id: "zapier", grant_type: "refresh_token", refresh_token: "refresh" })
    .reply(200, { access_token: "new", token_type: "Bearer", refresh_token: "newer", expires_in: 100 });
  const tokens = (await run(
    App.authentication.oauth2Config.refreshAccessToken as never,
    { authData: { ...authData, expires_at: "1" } } as never,
  )) as Record<string, string>;
  assert.equal(tokens.access_token, "new");
  assert.equal(tokens.refresh_token, "newer");
  assert.ok(Number(tokens.expires_at) > Date.now() + 90_000);
});

test("signing in sends the PKCE verifier and no secret", async () => {
  nock("https://api.teslemetry.com")
    .post("/oauth/token", {
      client_id: "zapier",
      grant_type: "authorization_code",
      code: "NAcode",
      redirect_uri: "https://zapier.com/return/",
      code_verifier: "verifier",
    })
    .reply(200, { access_token: "a", refresh_token: "b", expires_in: 100 });
  await run(App.authentication.oauth2Config.getAccessToken as never, {
    inputData: { code: "NAcode", redirect_uri: "https://zapier.com/return/", code_verifier: "verifier" },
  } as never);
});

test("turning on a Zap streams the field it needs, then subscribes again", async () => {
  api()
    .post("/api/events", { ...event, url: HOOK })
    .reply(400, refusal("field_not_streamed", "This vehicle does not stream BatteryLevel"));
  api()
    .patch(`/api/config/${VIN}`, { fields: { BatteryLevel: null } })
    .reply(200, { updated_vehicles: 1, skipped_vehicles: { missing_key: [] }, ignoredFields: [] });
  api()
    .post("/api/events", { ...event, url: HOOK })
    .reply(201, { response: { id: "sub" } });
  assert.deepEqual(await subscribe(), { id: "sub" });
});

for (const [name, answer, message] of [
  ["a skipped vehicle", { skipped_vehicles: { missing_key: [VIN] } }, /virtual key/],
  ["an ignored field", { updated_vehicles: 1, ignoredFields: ["BatteryLevel"] }, /BatteryLevel/],
] as const) {
  test(`turning on a Zap shows the reason for ${name}`, async () => {
    api().post("/api/events").reply(400, refusal("field_not_streamed", "not streamed"));
    api().patch(`/api/config/${VIN}`).reply(200, answer);
    await assert.rejects(subscribe(), message);
  });
}

test("turning on a Zap shows any other refusal and changes no settings", async () => {
  api().post("/api/events").reply(400, refusal("event_limit_reached", "Event subscription limit reached (100)"));
  await assert.rejects(subscribe(), /Event subscription limit reached/);
});

test("turning off a Zap succeeds when its subscription is already gone, and fails on any other refusal", async () => {
  const unsubscribe = () =>
    run(App.triggers.battery_below.operation.performUnsubscribe as never, {
      ...bundle({}),
      subscribeData: { id: "sub" },
    } as never);
  api().delete("/api/events/sub").reply(404, refusal("not_found", "No such subscription"));
  await unsubscribe();
  api().delete("/api/events/sub").reply(500, refusal("internal_error", "Try again"));
  await assert.rejects(unsubscribe(), /Try again/);
});

test("an energy site's trigger sends numbers, as the API requires", async () => {
  api()
    .post("/api/events", { event: "powerwall_below", site_id: 42, level: 30, url: HOOK })
    .reply(201, { response: { id: "sub" } });
  await run(App.triggers.powerwall_below.operation.performSubscribe as never, {
    ...bundle({ site_id: "42", level: "30" }),
    targetUrl: HOOK,
  } as never);
});

test("a refused command fails, and one that changes nothing succeeds", async () => {
  const stop = () => run(App.creates.stop_charging.operation.perform as never, bundle({ vin: VIN }) as never);
  const path = `/api/1/vehicles/${VIN}/command/charge_stop`;
  api().post(path).reply(200, { response: { result: false, reason: "could_not_wake_buses" } });
  await assert.rejects(stop(), /could_not_wake_buses/);
  api().post(path).reply(200, { response: { result: false, reason: "not_charging" } });
  assert.deepEqual(await stop(), { vin: VIN, result: true, reason: "not_charging" });
});

test("a Fahrenheit temperature never reaches the vehicle", async () => {
  await assert.rejects(
    run(App.creates.set_temperature.operation.perform as never, bundle({ vin: VIN, driver_temp: 70 }) as never),
    /Celsius/,
  );
});

test("vehicle telemetry reads only the topics without Tesla's tokens", async () => {
  const response = { vin: VIN, state: { value: "online" }, data: { BatteryLevel: { value: 72 } }, connectivity: {} };
  api()
    .get(`/api/1/vehicles/${VIN}/telemetry`)
    .query({ topics: "state;data;connectivity" })
    .reply(200, { response: { ...response, vehicle_data: { tokens: ["secret"] } } });
  assert.deepEqual(
    await run(App.searches.vehicle_telemetry.operation.perform as never, bundle({ vin: VIN }) as never),
    [{ id: VIN, ...response }],
  );
});

test("legacy vehicle data reads the cache and leaves out Tesla's tokens", async () => {
  api()
    .get(`/api/1/vehicles/${VIN}/vehicle_data`)
    .query({ use_cache: "true" })
    .reply(200, { response: { vin: VIN, state: "asleep", tokens: ["secret"] } });
  assert.deepEqual(
    await run(App.searches.vehicle_status.operation.perform as never, bundle({ vin: VIN }) as never),
    [{ id: VIN, vin: VIN, state: "asleep" }],
  );
});
