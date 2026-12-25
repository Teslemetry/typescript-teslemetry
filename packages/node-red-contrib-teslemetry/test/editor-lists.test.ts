import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDefinition } from "./helpers/editor.js";

// Intent: the editor shows every vehicle and energy site name as plain text,
// so a name can never become part of the page.

const VEHICLES = [
  ["5YJ3E1EA7KF000316", "Model 3"],
  ["7SAYGDEE5PF000317", '<b>Dad\'s</b> "Y" & <i>trailer</i>'],
];
const SITES = [
  ["2252147683", "Home", true],
  ["2252147684", '<b>Beach</b> "house" & <i>shed</i>', true],
];
const VEHICLE_OPTIONS = [
  ["5YJ3E1EA7KF000316", "Model 3 (5YJ3E1EA7KF000316)"],
  ["7SAYGDEE5PF000317", '<b>Dad\'s</b> "Y" & <i>trailer</i> (7SAYGDEE5PF000317)'],
];
const SITE_OPTIONS = [
  ["2252147683", "Home (2252147683)"],
  ["2252147684", '<b>Beach</b> "house" & <i>shed</i> (2252147684)'],
];

/** Opens a saved node's edit dialog with `answers` as Node-RED's replies. */
function openLists(type: string, saved: Record<string, string>, answers: Record<string, unknown>) {
  const { $, definition } = loadDefinition(type);
  $.getJSON = (url: string) => {
    const request = $.Deferred();
    return url in answers ? request.resolve(answers[url]) : request;
  };
  $("#node-input-teslemetryConfig").val("config");
  definition.oneditprepare.call({ ...saved, _def: definition });
  return (id: string) => {
    const list = $(id);
    return {
      selected: list.val(),
      options: Array.from(list[0].options, (option: any) => [option.value, option.textContent]),
    };
  };
}

for (const [type, first] of [
  ["teslemetry-vehicle-command", [["", "From msg.vin"]]],
  ["teslemetry-signal", []],
  ["teslemetry-event", [["", "All Vehicles"]]],
] as const) {
  test(`${type}: vehicle names are listed as typed and the saved vehicle stays selected`, () => {
    const list = openLists(type, { vin: "7SAYGDEE5PF000317" }, { "teslemetry/vehicles": VEHICLES });
    assert.deepEqual(list("#node-input-vin"), {
      selected: "7SAYGDEE5PF000317",
      options: [...first, ...VEHICLE_OPTIONS],
    });
  });
}

for (const [type, first] of [
  ["teslemetry-energy-command", [["", "From msg.siteId"]]],
  ["teslemetry-energy-event", []],
  ["teslemetry-energy-history", [["", "From msg.siteId"]]],
] as const) {
  test(`${type}: energy site names are listed as typed and the saved site stays selected`, () => {
    const list = openLists(type, { siteId: "2252147684" }, { "teslemetry/energy_sites": SITES });
    assert.deepEqual(list("#node-input-siteId"), {
      selected: "2252147684",
      options: [...first, ...SITE_OPTIONS],
    });
  });
}

test("teslemetry-signal: field names are listed as received and the saved field stays selected", () => {
  const list = openLists(
    "teslemetry-signal",
    { field: "VehicleSpeed" },
    { "teslemetry/fields": ["Soc", "<b>Gear</b>", "VehicleSpeed"] },
  );
  assert.deepEqual(list("#node-input-field"), {
    selected: "VehicleSpeed",
    options: [
      ["Soc", "Soc"],
      ["<b>Gear</b>", "<b>Gear</b>"],
      ["VehicleSpeed", "VehicleSpeed"],
    ],
  });
});
