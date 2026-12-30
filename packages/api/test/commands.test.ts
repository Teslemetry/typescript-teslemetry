import { test } from "node:test";
import assert from "node:assert/strict";
import { ENERGY_COMMANDS, VEHICLE_COMMANDS } from "../src/commands.js";

test("the catalog leaves out data-deleting, key-removing and raw routes", () => {
  for (const name of ["erase_user_data", "remove_key"]) {
    assert.equal(VEHICLE_COMMANDS[name], undefined, name);
  }
  for (const name of ["command", "add_authorized_client", "remove_authorized_client", "set_local_site_config"]) {
    assert.equal(ENERGY_COMMANDS[name], undefined, name);
  }
});

test("a GET sharing a path with a POST is named get_<route>", () => {
  assert.equal(VEHICLE_COMMANDS.charge_on_solar.method, "POST");
  assert.equal(VEHICLE_COMMANDS.get_charge_on_solar.method, "GET");
  assert.equal(VEHICLE_COMMANDS.get_charge_on_solar.path, VEHICLE_COMMANDS.charge_on_solar.path);
});

test("energy commands that need a paired gateway are flagged", () => {
  assert.equal(ENERGY_COMMANDS.dispatch_battery_power.paired, true);
  assert.equal(ENERGY_COMMANDS.operation.paired, undefined);
});

// Node-RED offers a Cybertruck command only for a Cybertruck, from the spec's
// `x-models`. This description does not name the model, so only the mark sets it.
test("commands the spec marks for one model carry that model", () => {
  assert.deepEqual(VEHICLE_COMMANDS.set_lightbar_ditch.models, ["Cybertruck"]);
  assert.equal(VEHICLE_COMMANDS.flash_lights.models, undefined);
});

// `paired` is for energy gateways only: the same spec mark on a vehicle route
// means a virtual key.
test("a vehicle command that needs a virtual key is not flagged as paired", () => {
  assert.equal(VEHICLE_COMMANDS.ping.paired, undefined);
});

// A regeneration must not put a command in front of users before it is approved.
test("unapproved commands stay out, and an approved one of the same name stays in", () => {
  const paths = [...Object.values(VEHICLE_COMMANDS), ...Object.values(ENERGY_COMMANDS)].map((spec) => spec.path);
  for (const path of [
    "/api/1/vehicles/{vin}/command/open_tonneau",
    "/api/1/vehicles/{vin}/command/parental_controls_set_speed_limit",
    "/api/1/energy_sites/{id}/site_status",
  ]) {
    assert.ok(!paths.includes(path), path);
  }
  assert.equal(
    VEHICLE_COMMANDS.parental_controls_set_speed_limit.path,
    "/api/1/vehicles/{vin}/custom_command/parental_controls_set_speed_limit",
  );
});
