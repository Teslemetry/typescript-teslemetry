import { test } from "node:test";
import assert from "node:assert/strict";
import { ENERGY_COMMANDS, VEHICLE_COMMANDS } from "@teslemetry/api";
import { SECRET_CREDENTIALS } from "../src/catalog.js";
import energyCommand from "../src/nodes/teslemetry-energy-command.js";
import vehicleCommand from "../src/nodes/teslemetry-vehicle-command.js";
import { loadDefinition } from "./helpers/editor.js";
import { acceptOrderNames } from "./helpers/navigationOrder.js";

/** What Node-RED sends the editor instead of a saved password credential. */
const SAVED = "__PWRD__";

type NodeType = "teslemetry-vehicle-command" | "teslemetry-energy-command";
type Secrets = { pin?: string; password?: string };

/** Opens a saved node's edit dialog. `done` presses Done and returns what Node-RED would store. */
function openNode(
  type: NodeType,
  saved: { command: string; args?: Record<string, { type: string; value: string }> },
  { secrets = {}, catalogFails = false }: { secrets?: Secrets; catalogFails?: boolean } = {},
) {
  const { $, window, definition } = loadDefinition(type);
  // No energy command takes a PIN today, so the energy node gets the vehicle list too.
  const catalog = [...Object.values(VEHICLE_COMMANDS), ...Object.values(ENERGY_COMMANDS)];
  $.getJSON = (url: string) => {
    const request = $.Deferred();
    if (url !== "teslemetry/commands") return request;
    return catalogFails ? request.reject({}, "error", "offline") : request.resolve(catalog);
  };
  window.console.error = () => {};

  const node = { ...structuredClone(saved), _def: definition } as Record<string, any>;
  // Node-RED fills these before oneditprepare and reads them after oneditsave.
  for (const name of Object.keys(definition.credentials)) {
    $(`#node-input-${name}`).val(secrets[name as keyof Secrets] ? SAVED : "");
  }
  definition.oneditprepare.call(node);

  return {
    selectCommand: (command: string) => $("#node-input-command").val(command).trigger("change"),
    field(name: string) {
      const row = $("#node-input-args-container .form-row").filter(
        (_: number, el: unknown) => $(el).find("label").text() === name,
      );
      return { typed: row.find(".teslemetry-arg"), box: row.find(".red-ui-typedInput-input") };
    },
    done() {
      definition.oneditsave.call(node);
      const credentials: Record<string, string> = {};
      for (const name of Object.keys(definition.credentials)) {
        credentials[name] = $(`#node-input-${name}`).val();
      }
      return { args: JSON.parse(JSON.stringify(node.args ?? null)), credentials };
    },
  };
}

// Intent of the PIN and password tests: a PIN or password typed into a command node is
// kept as a Node-RED credential and never in the flow file.
for (const type of ["teslemetry-vehicle-command", "teslemetry-energy-command"] as const) {
  test(`${type}: a newly typed PIN is masked and saved outside the flow`, () => {
    const node = openNode(type, { command: "speed_limit_activate", args: {} });
    const { typed, box } = node.field("pin");
    typed.typedInput("type", "cred");
    typed.typedInput("value", "4321");
    assert.equal(box.attr("type"), "password");
    assert.deepEqual(node.done(), {
      args: { pin: { type: "cred", value: "" } },
      credentials: { pin: "4321", password: "" },
    });
  });

  test(`${type}: opening and saving an old node moves its PIN out of the flow`, () => {
    const node = openNode(type, {
      command: "speed_limit_activate",
      args: { pin: { type: "str", value: "4321" } },
    });
    assert.equal(node.field("pin").box.attr("type"), "password");
    assert.deepEqual(node.done(), {
      args: { pin: { type: "cred", value: "" } },
      credentials: { pin: "4321", password: "" },
    });
  });

  test(`${type}: a PIN from a message stays a message field`, () => {
    const args = { pin: { type: "msg", value: "payload.code" } };
    const node = openNode(type, { command: "speed_limit_activate", args });
    assert.deepEqual(node.done(), { args, credentials: { pin: "", password: "" } });
  });
}

test("an old node's PIN leaves the flow even when the command list fails to load", () => {
  const node = openNode(
    "teslemetry-vehicle-command",
    { command: "speed_limit_activate", args: { pin: { type: "str", value: "4321" } } },
    { catalogFails: true },
  );
  assert.deepEqual(node.done(), {
    args: { pin: { type: "cred", value: "" } },
    credentials: { pin: "4321", password: "" },
  });
});

test("saving a node again keeps its stored PIN", () => {
  const args = { pin: { type: "cred", value: "" } };
  const node = openNode(
    "teslemetry-vehicle-command",
    { command: "speed_limit_activate", args },
    { secrets: { pin: "4321" } },
  );
  assert.deepEqual(node.done(), { args, credentials: { pin: SAVED, password: "" } });
});

test("switching to a command without a PIN deletes the stored one", () => {
  const node = openNode(
    "teslemetry-vehicle-command",
    { command: "speed_limit_activate", args: { pin: { type: "cred", value: "" } } },
    { secrets: { pin: "4321" } },
  );
  node.selectCommand("door_lock");
  assert.deepEqual(node.done(), { args: {}, credentials: { pin: "", password: "" } });
});

test("every secret command field is a credential in both command nodes, in the editor and the runtime", () => {
  const secretFields = new Set(
    [...Object.values(VEHICLE_COMMANDS), ...Object.values(ENERGY_COMMANDS)]
      .flatMap((spec) => spec.fields)
      .filter((field) => field.sensitive)
      .map((field) => field.name),
  );
  assert.deepEqual([...secretFields].sort(), Object.keys(SECRET_CREDENTIALS).sort());
  const registered: Record<string, unknown> = {};
  const RED = {
    nodes: {
      registerType: (type: string, _constructor: unknown, options?: { credentials?: unknown }) => {
        registered[type] = options?.credentials;
      },
    },
  };
  vehicleCommand(RED as never);
  energyCommand(RED as never);
  for (const type of ["teslemetry-vehicle-command", "teslemetry-energy-command"] as const) {
    assert.deepEqual(registered[type], SECRET_CREDENTIALS);
    const { $, definition } = loadDefinition(type);
    assert.deepEqual(structuredClone(definition.credentials), SECRET_CREDENTIALS);
    for (const name of secretFields) assert.equal($(`input#node-input-${name}`).length, 1);
  }
});

// Intent: a navigation order already typed into a node as a number survives the
// API starting to take names, and a name can be picked.
test("a saved navigation order number is kept once the field also takes names", (t) => {
  acceptOrderNames(t);
  const args = {
    lat: { type: "num", value: "-27.47" },
    lon: { type: "num", value: "153.02" },
    order: { type: "num", value: "1" },
  };
  const node = openNode("teslemetry-vehicle-command", { command: "navigation_gps_request", args });
  assert.deepEqual(node.done().args, args);

  const { typed } = node.field("order");
  typed.typedInput("type", "enum");
  typed.typedInput("value", "append");
  assert.deepEqual(node.done().args, { ...args, order: { type: "enum", value: "append" } });
});
