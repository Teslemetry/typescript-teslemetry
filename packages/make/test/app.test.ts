import assert from "node:assert/strict";
import { test } from "node:test";
import { ENERGY_COMMANDS, VEHICLE_COMMANDS } from "@teslemetry/api";
import { SITE_CALLS, VEHICLE_CALLS } from "../src/allowed-calls.js";
import { app } from "../src/app.js";
import { evaluate } from "./iml.js";

const VIN = "5YJ3E1EA7KF000000";

type Check = { temp: Record<string, string>; response: { valid: { condition: string } } };
type Call = { condition: { condition: string } };

/** Whether "Make an API call" sends this call. */
function sends(method: string, url: string): boolean {
  const [check, call] = app.modules.makeApiCall.api as [Check, Call];
  const parameters = { method, url };
  const temp = Object.fromEntries(Object.entries(check.temp).map(([name, text]) => [name, evaluate(text, { parameters })]));
  const answers = [check.response.valid.condition, call.condition.condition].map((text) =>
    evaluate(text, { parameters, temp }),
  );
  assert.equal(answers[0], answers[1], "both checks give the same answer");
  return answers[0] === true;
}

// Make refused the first real sign-in on 1 January 2027: its expression language
// has no base64url. This verifier and challenge are from a run on Make itself.
test("the sign-in sends the PKCE challenge of its verifier", () => {
  const { authorize } = app.connection.api as { authorize: { qs: { code_challenge: string } } };
  const codeVerifier = "fb6a88fb-7f4c-4f88-8b3a-d7698db7c21107b1e408-2cb1-465c-a67f-914583d191f3";
  assert.equal(
    evaluate(authorize.qs.code_challenge, { temp: { codeVerifier } }),
    "-wqXx4_zgrmwa75Wi5CPx4yRBY-MrX-PwJtug2A1Vz8",
  );
});

test("the API call module sends the offered commands and reads", () => {
  for (const [method, url] of [
    ["GET", "/api/1/products"],
    ["GET", "api/metadata"],
    ["GET", `/api/1/vehicles/${VIN}/vehicle_data`],
    ["GET", `/api/1/vehicles/${VIN}/custom_command/charge_on_solar`],
    ["GET", "/api/1/energy_sites/123/live_status"],
    ["POST", `/api/1/vehicles/${VIN}/command/door_unlock`],
    ["POST", `/api/1/vehicles/${VIN}/wake_up`],
    ["POST", "/api/1/energy_sites/123/storm_mode"],
    ["PATCH", `/api/config/${VIN}`],
  ]) {
    assert.equal(sends(method, url), true, `${method} ${url}`);
  }
});

test("the API call module refuses the excluded commands, however they are written", () => {
  const vehicle = `/api/1/vehicles/${VIN}`;
  const site = "/api/1/energy_sites/123";
  for (const [method, url] of [
    ...[
      "command/erase_user_data",
      "command/remote_start_drive",
      "command/set_valet_mode",
      "command/reset_valet_pin",
      "command/set_pin_to_drive",
      "command/speed_limit_activate",
      "command/open_tonneau",
      "command/set_low_power_mode",
      "command/brand_new_command",
      "custom_command/remove_key",
      "custom_command/parental_controls",
      "custom_command/closure",
      "invitations",
    ].map((path) => ["POST", `${vehicle}/${path}`]),
    ...["command", "command/add_authorized_client", "command/set_island_mode", "time_of_use_settings"].map((path) => [
      "POST",
      `${site}/${path}`,
    ]),
    ["GET", `${site}/command/device_cert`],
    ["GET", `${site}/tariff_rate`],
    ["POST", "/api/automations"],
    ["DELETE", `/api/config/${VIN}`],
    ["POST", `${vehicle}/command/door_lock/../erase_user_data`],
    ["POST", `${vehicle}/command%2Ferase_user_data`],
    ["GET", `${site}/%63ommand/device_cert`],
    ["GET", `${site}/COMMAND/device_cert`],
    ["POST", `${vehicle}/command/door_lock?x=1`],
    ["POST", `${vehicle}/command/door_lock|POST:vehicles:wake_up`],
    ["post", `//${vehicle}/command/erase_user_data`],
    ["GET", "//example.com/api/metadata"],
  ]) {
    assert.equal(sends(method, url), false, `${method} ${url}`);
  }
});

test("the API call module returns a read without Tesla's access tokens", () => {
  const [, call] = app.modules.makeApiCall.api as { response: { output: { body: string } } }[];
  const returned = (body: unknown) => evaluate(call.response.output.body, { body });
  const vehicle = { vin: VIN, tokens: ["secret1", "secret2"], backseat_token: "secret3", state: "online" };
  const clean = { vin: VIN, tokens: null, backseat_token: null, state: "online" };
  assert.deepEqual(returned({ response: [vehicle, vehicle], count: 2 }), { response: [clean, clean], count: 2 });
  assert.deepEqual(returned({ response: vehicle }), { response: clean });
  assert.equal(returned(undefined), null);
});

test("every call the module may send is in the SDK's command catalog", () => {
  const catalog = new Set(
    [...Object.values(VEHICLE_COMMANDS), ...Object.values(ENERGY_COMMANDS)].map(({ method, path }) => `${method} ${path}`),
  );
  const missing = [
    ...VEHICLE_CALLS.filter((call) => call !== "POST:wake_up").map((call) => call.replace(":", " /api/1/vehicles/{vin}/")),
    ...SITE_CALLS.map((call) => call.replace(":", " /api/1/energy_sites/{id}/")),
  ].filter((call) => !catalog.has(call));
  assert.deepEqual(missing, []);
});

test("a skipped vehicle or an ignored field stops the webhook with the reason", () => {
  const [, patch] = app.webhooks.vehicleEvents.attach as { response: { valid: { condition: string; message: string } } }[];
  const { condition, message } = patch.response.valid;
  // A list in Make starts at 1.
  const answer = (reasons: Record<string, string[]>, ignored: string[] = []) => {
    const list = (items: string[] = []) => [undefined, ...items];
    const skipped_vehicles = Object.fromEntries(
      ["missing_key", "unsupported_hardware", "unsupported_firmware", "max_configs"].map((name) => [name, list(reasons[name])]),
    );
    const variables = { body: { skipped_vehicles, ignoredFields: list(ignored) }, temp: { field: "BatteryLevel" } };
    return evaluate(condition, variables) === true ? undefined : String(evaluate(message, variables));
  };
  assert.equal(answer({}), undefined);
  assert.match(answer({ missing_key: [VIN] })!, /virtual key/);
  assert.match(answer({ unsupported_firmware: [VIN] })!, /too old/);
  assert.match(answer({ max_configs: [VIN] })!, /as many apps/);
  assert.match(answer({}, ["BatteryLevel"])!, /BatteryLevel/);
});

test("a vehicle that refuses a command fails the module, unless it was already done", () => {
  const { valid } = (app.modules.controlLocks.api as { response: { valid: { condition: string } } }).response;
  const passes = (response: object) => evaluate(valid.condition, { body: { response } });
  assert.equal(passes({ result: true, reason: "" }), true);
  assert.equal(passes({ result: false, reason: "already_set" }), true);
  assert.equal(passes({ result: false, reason: "user_present" }), false);
  assert.equal(passes({ result: false }), false);
});
