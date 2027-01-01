import { SITE_CALLS, VEHICLE_CALLS } from "./allowed-calls.js";
import type { Field, Module } from "./types.js";

// Reads the command catalog leaves out.
const REFUSED_READS = ["command", "backup_time_remaining", "charger_live_status", "site_status", "tariff_rate"];

const named = (prefix: string, calls: string[]) =>
  calls.map((call) => {
    const [method, path] = call.split(":");
    return `${method}:${prefix}:${path}`;
  });

const ALLOWED = [...named("vehicles", VEHICLE_CALLS), ...named("energy_sites", SITE_CALLS), "PATCH:config"];

// Make has no custom functions without its support team's help, so the check is
// built from IML's own functions. Make reads a text between slashes as a
// regular expression. If it did not, nothing would match and every call would
// be refused.
const temp = {
  path: "{{replace(parameters.url, '/^[/]+/', '')}}",
  // "POST:vehicles:command/door_lock" for a command of any vehicle.
  call:
    "{{upper(parameters.method) + ':' + " +
    "replace(replace(replace(replace(parameters.url, '/^[/]+/', ''), " +
    "'/^api/1/vehicles/[A-Za-z0-9]+//', 'vehicles:'), " +
    "'/^api/1/energy_sites/[0-9]+//', 'energy_sites:'), " +
    "'/^api/config/[A-Za-z0-9]+$/', 'config')}}",
  allowed: `|${ALLOWED.join("|")}|`,
};

// Only plain characters: an encoded slash, a dot or a question mark could make
// the API read another path than the one checked here.
const plain = "length(replace(temp.path, '/[A-Za-z0-9/_-]/g', '')) == 0";
const listed = "contains(temp.allowed, '|' + temp.call + '|')";
const read = ["upper(parameters.method) == 'GET'"]
  .concat(REFUSED_READS.map((word) => `!contains(lower(temp.path), '${word}')`))
  .join(" && ");
const permitted = `{{${plain} && (${listed} || (${read}))}}`;

// Vehicle reads hold Tesla's access tokens for the vehicle, which do not belong
// in a scenario's history. They can be at any depth, and omit() reaches only one.
// The patterns have no backslash, which Make may read as an escape.
const withoutTokens =
  "{{parseJSON(replace(replace(ifempty(createJSON(body), 'null'), " +
  `'/"tokens"[^"[]*[[][^{}]*?]/g', '"tokens":null'), ` +
  `'/"backseat_token"[^"a-z]*"[^"]*"/g', '"backseat_token":null'))}}`;

const REFUSAL =
  "This module does not send this call. It reads from the API and sends the commands Teslemetry offers in Make. Give the path without a query string, such as /api/1/products.";

const pairs = (name: string, label: string, more: object = {}): Field => ({
  name,
  type: "array",
  label,
  spec: [
    { name: "key", type: "text", label: "Key" },
    { name: "value", type: "text", label: "Value" },
  ],
  ...more,
});

export const makeApiCall: Module = {
  type: "universal",
  label: "Make an API call",
  description:
    "Sends a custom API call to Teslemetry. You can use this to call endpoints that aren't covered by existing modules.",
  api: [
    { temp, response: { valid: { condition: permitted, message: REFUSAL, type: "DataError" } } },
    {
      // Checked again here, because Make does not promise that `valid` stops a
      // step that sends no request.
      condition: {
        condition: permitted,
        default: { statusCode: 403, headers: {}, body: { response: null, error: "not_offered", error_description: REFUSAL } },
      },
      url: "/{{temp.path}}",
      method: "{{upper(parameters.method)}}",
      headers: { "{{...}}": "{{toCollection(parameters.headers, 'key', 'value')}}" },
      qs: { "{{...}}": "{{toCollection(parameters.qs, 'key', 'value')}}" },
      type: "text",
      body: "{{parameters.body}}",
      response: { output: { body: withoutTokens, headers: "{{headers}}", statusCode: "{{statusCode}}" } },
      log: { sanitize: ["request.headers.authorization", "response.body"] },
    },
  ],
  parameters: [],
  expect: [
    {
      name: "url",
      type: "text",
      label: "URL",
      required: true,
      help: "Enter a path relative to `https://api.teslemetry.com`. For example: `/api/1/products`. Find the paths in the [API reference](https://api.teslemetry.com/docs).",
    },
    {
      name: "method",
      type: "select",
      label: "Method",
      required: true,
      default: "GET",
      options: ["GET", "POST", "PATCH"].map((method) => ({ label: method, value: method })),
      help: "POST sends commands, and PATCH changes a vehicle's streaming settings at `/api/config/{vin}`. Other changes are refused.",
    },
    pairs("headers", "Headers", {
      help: "You don't have to add authorization headers; we already did that for you.",
      default: [{ key: "Content-Type", value: "application/json" }],
    }),
    pairs("qs", "Query String"),
    { name: "body", type: "any", label: "Body" },
  ],
  interface: [
    { name: "body", type: "any", label: "Body" },
    { name: "headers", type: "collection", label: "Headers" },
    { name: "statusCode", type: "number", label: "Status code" },
  ],
  samples: {},
};
