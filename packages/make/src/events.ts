import { siteField, vehicleField } from "./products.js";
import type { Field, Module, Webhook } from "./types.js";

type Event = {
  label: string;
  /** The API's event name. */
  value: string;
  help?: string;
  /** Whether the event compares with a percentage. */
  level?: boolean;
};

const CHARGE_HELP = "This can happen more than once while the vehicle stays plugged in, such as when it tops up.";
const HOME_HELP =
  "Home is the home saved in the vehicle's active driver profile, so changing drivers can also start the scenario.";
const GRID_HELP =
  "A power cut that also cuts the site's internet is reported late or not at all. Choosing to go off-grid does not count.";

const VEHICLE_EVENTS: Event[] = [
  { value: "plugged_in", label: "Plugged in" },
  { value: "charging_started", label: "Charging started", help: CHARGE_HELP },
  { value: "charging_finished", label: "Charging finished", help: `The vehicle has charged to its limit. ${CHARGE_HELP}` },
  {
    value: "charging_stopped",
    label: "Charging stopped",
    help: `Charging stopped before its limit because it was stopped, unplugged or lost power. ${CHARGE_HELP}`,
  },
  { value: "battery_below", label: "Battery below a level", level: true },
  { value: "arrived_home", label: "Arrived home", help: HOME_HELP },
  { value: "left_home", label: "Left home", help: HOME_HELP },
];

const SITE_EVENTS: Event[] = [
  { value: "grid_lost", label: "Grid lost", help: GRID_HELP },
  { value: "grid_restored", label: "Grid restored", help: GRID_HELP },
  { value: "powerwall_above", label: "Powerwall above a level", level: true },
  { value: "powerwall_below", label: "Powerwall below a level", level: true },
];

const levelField: Field = {
  name: "level",
  type: "uinteger",
  label: "Level (%)",
  required: true,
  validate: { min: 1, max: 99 },
  help: "From 1 to 99. The scenario starts again only after the charge has moved 1 point back past this level.",
};

const eventField = (events: Event[]): Field => ({
  name: "event",
  type: "select",
  label: "Event",
  required: true,
  options: events.map(({ label, value, help, level }) => {
    const nested = [
      ...(help ? [{ type: "banner", title: label, text: help, theme: "info" }] : []),
      ...(level ? [levelField] : []),
    ];
    return { label, value, ...(nested.length ? { nested } : {}) };
  }),
});

/** Adds the subscription. Only the events that compare with a level take one. */
const subscribe = (events: Event[], product: object) => ({
  url: "/api/events",
  method: "POST",
  body: {
    event: "{{parameters.event}}",
    ...product,
    level: `{{if(${events
      .filter(({ level }) => level)
      .map(({ value }) => `parameters.event == '${value}'`)
      .join(" || ")}, parameters.level, undefined)}}`,
    url: "{{webhook.url}}",
  },
  response: { data: { externalHookId: "{{body.response.id}}" } },
  // Whoever holds the address can start the scenario.
  log: { sanitize: ["request.headers.authorization", "request.body.url"] },
});

const detach = { url: "/api/events/{{webhook.externalHookId}}", method: "DELETE" };

const skipped = (reason: string) => `body.skipped_vehicles.${reason}[1]`;

// The API refuses a vehicle event whose field the customer does not stream, and
// Make cannot send another request after an HTTP error. So look first, and add
// the field when it is missing.
const streamField = [
  {
    url: "/api/config/{{parameters.vin}}",
    temp: {
      field:
        "{{switch(parameters.event, 'battery_below', 'BatteryLevel', 'arrived_home', 'LocatedAtHome', 'left_home', 'LocatedAtHome', 'DetailedChargeState')}}",
    },
    response: { temp: { streamed: "{{get(body.fields, temp.field)}}" } },
  },
  {
    condition: "{{!temp.streamed}}",
    url: "/api/config/{{parameters.vin}}",
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    type: "text",
    // null keeps the interval of a field that is already there.
    body: '{"fields":{"{{temp.field}}":null}}',
    response: {
      // The API answers 200 also when it skipped the vehicle or ignored the field.
      valid: {
        condition: `{{!${["missing_key", "unsupported_hardware", "unsupported_firmware", "max_configs"]
          .map(skipped)
          .join(" && !")} && !body.ignoredFields[1]}}`,
        message: `{{if(${skipped("missing_key")}, 'The Teslemetry virtual key is not on the vehicle. Add it in the Teslemetry console, then try again.', if(${skipped("unsupported_hardware")}, 'The hardware of this vehicle does not support streaming.', if(${skipped("unsupported_firmware")}, 'The software of this vehicle is too old to stream. Update the vehicle, then try again.', if(${skipped("max_configs")}, 'The vehicle already streams to as many apps as it allows. Remove one, then try again.', 'This event needs ' + temp.field + ', which the vehicle or its Tesla permissions do not allow Teslemetry to stream.'))))}}`,
        type: "DataError",
      },
    },
  },
];

const streamingBanner: Field = {
  type: "banner",
  title: "This changes your streaming settings",
  text: "If the data this event needs is not streamed yet, saving adds it to the vehicle's Teslemetry streaming settings. It stays there when you delete the webhook.",
  theme: "info",
};

export const webhooks: Record<string, Webhook> = {
  vehicleEvents: {
    label: "Vehicle event",
    parameters: [vehicleField, eventField(VEHICLE_EVENTS), streamingBanner],
    api: { output: "{{body}}" },
    attach: [...streamField, subscribe(VEHICLE_EVENTS, { vin: "{{parameters.vin}}" })],
    detach,
  },
  siteEvents: {
    label: "Energy site event",
    parameters: [siteField, eventField(SITE_EVENTS)],
    api: { output: "{{body}}" },
    attach: subscribe(SITE_EVENTS, { site_id: "{{parameters.site_id}}" }),
    detach,
  },
};

const message = (product: Field): Field[] => [
  { name: "id", type: "text", label: "Event ID" },
  { name: "event", type: "text", label: "Event" },
  { name: "created_at", type: "date", label: "Date created" },
  product,
  { name: "name", type: "text", label: "Name" },
  { name: "level", type: "number", label: "Level (%)" },
  { name: "value", type: "number", label: "Charge (%)" },
];

const watch = (webhook: string, label: string, description: string, product: Field, sample: object): Module => ({
  type: "instant_trigger",
  label,
  description,
  webhook,
  api: {},
  parameters: [],
  expect: [],
  interface: message(product),
  samples: { id: "3f1c9a7be2d04856", created_at: "2027-01-01T00:00:00.000Z", ...sample },
});

export const triggers: Record<string, Module> = {
  watchVehicleEvents: watch(
    "vehicleEvents",
    "Watch vehicle events",
    "Triggers when a vehicle is plugged in, starts, finishes or stops charging, falls below a battery level, arrives home or leaves home.",
    { name: "vin", type: "text", label: "VIN" },
    { event: "battery_below", vin: "5YJ3E1EA7KF000000", name: "Model 3", level: 50, value: 49.5 },
  ),
  watchSiteEvents: watch(
    "siteEvents",
    "Watch energy site events",
    "Triggers when an energy site loses the grid or gets it back, or its Powerwall rises above or falls below a level.",
    { name: "site_id", type: "number", label: "Energy site ID" },
    { event: "powerwall_below", site_id: 1234567890, name: "Home", level: 50, value: 49.5 },
  ),
};
