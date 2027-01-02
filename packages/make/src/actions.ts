import { siteField, vehicleField } from "./products.js";
import type { Field, Module } from "./types.js";

const CREDITS = "Uses 1 command credit, and 20 more if the vehicle is asleep and has to be woken.";

// These reasons mean the vehicle is already in the requested state, so they
// are not failures.
const ALREADY_DONE = ["already_set", "not_charging", "requested"];

const vehiclePath = "/api/1/vehicles/{{encodeURL(parameters.vin)}}";
const sitePath = "/api/1/energy_sites/{{encodeURL(parameters.site_id)}}";

const select = (name: string, label: string, options: [label: string, value: string, more?: object][]): Field => ({
  name,
  type: "select",
  label,
  required: true,
  options: options.map(([optionLabel, value, more]) => ({ label: optionLabel, value, ...more })),
});

const vehicleCommand = (
  label: string,
  description: string,
  command: string,
  { fields = [], body = {} }: { fields?: Field[]; body?: object } = {},
): Module => ({
  type: "action",
  crud: "update",
  label,
  description,
  api: {
    url: `${vehiclePath}/command/${command}`,
    method: "POST",
    body,
    response: {
      // A command the vehicle did not carry out still answers HTTP 200.
      valid: {
        condition: `{{body.response.result != false || ${ALREADY_DONE.map((reason) => `body.response.reason == '${reason}'`).join(" || ")}}}`,
        message: "The vehicle refused the command: {{ifempty(body.response.reason, 'it gave no reason')}}",
        type: "RuntimeError",
      },
      output: { vin: "{{parameters.vin}}", result: true, reason: "{{body.response.reason}}" },
    },
  },
  parameters: [],
  expect: [{ ...vehicleField, help: CREDITS }, ...fields],
  interface: [
    { name: "vin", type: "text", label: "VIN" },
    { name: "result", type: "boolean", label: "Result" },
    { name: "reason", type: "text", label: "Reason" },
  ],
  samples: { vin: "5YJ3E1EA7KF000000", result: true, reason: "" },
});

/** Changes one setting of an energy site. */
const siteSetting = (label: string, description: string, route: string, field: Field): Module => ({
  type: "action",
  crud: "update",
  label,
  description,
  api: {
    url: `${sitePath}/${route}`,
    method: "POST",
    body: { [field.name!]: `{{parameters.${field.name}}}` },
    response: { output: { site_id: "{{parameters.site_id}}", message: "{{body.response.message}}" } },
  },
  parameters: [],
  expect: [siteField, field],
  interface: [
    { name: "site_id", type: "number", label: "Energy site ID" },
    { name: "message", type: "text", label: "Message" },
  ],
  samples: { site_id: 1234567890, message: "Updated" },
});

const number = (name: string, label: string): Field => ({ name, type: "number", label });
const text = (name: string, label: string): Field => ({ name, type: "text", label });
const boolean = (name: string, label: string): Field => ({ name, type: "boolean", label });
const collection = (name: string, label: string, spec: Field[]): Field => ({ name, type: "collection", label, spec });

/** A streamed field: its value and when Teslemetry received it. */
const signal = (name: string, label: string, type: string): Field =>
  collection(name, label, [
    { name: "value", type, label: "Value" },
    { name: "createdAt", type: "date", label: "Received at" },
  ]);

// The API would take 70 meant as Fahrenheit for the hottest setting.
const celsius = { type: "number", validate: { min: 15, max: 28 } };

export const vehicleActions: Record<string, Module> = {
  getVehicleTelemetry: {
    type: "action",
    crud: "read",
    label: "Get vehicle telemetry",
    description: "Returns the latest values a vehicle has streamed to Teslemetry, without waking it.",
    api: {
      url: `${vehiclePath}/telemetry`,
      // Every topic would include vehicle_data, which holds Tesla's access tokens.
      qs: { topics: "state;data;connectivity" },
      response: {
        valid: {
          condition: "{{body.response}}",
          message: "Teslemetry has not received telemetry from this vehicle yet.",
          type: "DataError",
        },
        output: {
          vin: "{{parameters.vin}}",
          state: "{{body.response.state}}",
          data: "{{body.response.data}}",
          connectivity: "{{body.response.connectivity}}",
        },
      },
    },
    parameters: [],
    expect: [
      {
        ...vehicleField,
        help: "Uses no command credits. Returns only the fields the vehicle streams, which you choose in the Teslemetry console.",
      },
    ],
    interface: [
      text("vin", "VIN"),
      signal("state", "State", "text"),
      collection("data", "Streamed fields", [
        signal("BatteryLevel", "Battery level (%)", "number"),
        signal("ChargeLimitSoc", "Charge limit (%)", "number"),
        signal("DetailedChargeState", "Charging state", "text"),
        signal("InsideTemp", "Inside temperature (°C)", "number"),
        signal("OutsideTemp", "Outside temperature (°C)", "number"),
        signal("Locked", "Locked", "boolean"),
        signal("Odometer", "Odometer (mi)", "number"),
      ]),
      { name: "connectivity", type: "collection", label: "Connectivity" },
    ],
    samples: {
      vin: "5YJ3E1EA7KF000000",
      state: { value: "online", createdAt: "2027-01-01T00:00:00.000Z" },
      data: {
        BatteryLevel: { value: 72, createdAt: "2027-01-01T00:00:00.000Z" },
        DetailedChargeState: { value: "DetailedChargeStateDisconnected", createdAt: "2027-01-01T00:00:00.000Z" },
        Locked: { value: true, createdAt: "2027-01-01T00:00:00.000Z" },
      },
    },
  },
  // The key stays from before the module was renamed, because scenarios hold it.
  getVehicleStatus: {
    type: "action",
    crud: "read",
    label: "Get legacy vehicle data",
    description: "Returns data from a vehicle that cannot stream, without waking it. Can use command credits. For other vehicles, use Get vehicle telemetry.",
    api: {
      url: `${vehiclePath}/vehicle_data`,
      qs: { use_cache: true },
      response: {
        valid: {
          condition: "{{body.response}}",
          message: "Teslemetry has not received data from this vehicle yet.",
          type: "DataError",
        },
        // Tesla's access tokens for the vehicle do not belong in a scenario's history.
        output: "{{omit(body.response, 'tokens', 'backseat_token')}}",
      },
      log: {
        sanitize: [
          "request.headers.authorization",
          "response.body.response.tokens",
          "response.body.response.backseat_token",
        ],
      },
    },
    parameters: [],
    expect: [
      {
        ...vehicleField,
        help: "Uses up to 2 command credits. Free if Teslemetry's copy is under 20 minutes old or the vehicle is not online.",
      },
    ],
    interface: [
      text("vin", "VIN"),
      text("display_name", "Name"),
      text("state", "State"),
      collection("charge_state", "Charge state", [
        number("battery_level", "Battery level (%)"),
        number("battery_range", "Battery range (mi)"),
        number("charge_limit_soc", "Charge limit (%)"),
        text("charging_state", "Charging state"),
        number("charger_power", "Charger power (kW)"),
        number("time_to_full_charge", "Time to full charge (hours)"),
      ]),
      collection("climate_state", "Climate state", [
        number("inside_temp", "Inside temperature (°C)"),
        number("outside_temp", "Outside temperature (°C)"),
        number("driver_temp_setting", "Driver temperature setting (°C)"),
        boolean("is_climate_on", "Climate on"),
      ]),
      collection("drive_state", "Drive state", [
        number("latitude", "Latitude"),
        number("longitude", "Longitude"),
        number("speed", "Speed (mph)"),
        text("shift_state", "Gear"),
      ]),
      collection("vehicle_state", "Vehicle state", [
        boolean("locked", "Locked"),
        number("odometer", "Odometer (mi)"),
        text("car_version", "Software version"),
        boolean("sentry_mode", "Sentry Mode"),
      ]),
    ],
    samples: {
      vin: "5YJ3E1EA7KF000000",
      display_name: "Model 3",
      state: "online",
      charge_state: { battery_level: 72, charge_limit_soc: 80, charging_state: "Disconnected" },
      climate_state: { inside_temp: 21.5, outside_temp: 18, is_climate_on: false },
      vehicle_state: { locked: true, odometer: 12345.6 },
    },
  },
  controlCharging: vehicleCommand(
    "Start or stop charging",
    "Starts charging a vehicle that is plugged in, or stops charging it.",
    "{{if(parameters.action == 'start', 'charge_start', 'charge_stop')}}",
    {
      fields: [
        select("action", "Action", [
          ["Start charging", "start"],
          ["Stop charging", "stop"],
        ]),
      ],
    },
  ),
  setChargeLimit: vehicleCommand(
    "Set a charge limit",
    "Sets the level a vehicle charges to.",
    "set_charge_limit",
    {
      fields: [
        {
          name: "percent",
          type: "uinteger",
          label: "Charge limit (%)",
          required: true,
          validate: { min: 50, max: 100 },
          help: "From 50 to 100.",
        },
      ],
      body: { percent: "{{parameters.percent}}" },
    },
  ),
  controlClimate: vehicleCommand(
    "Turn climate on or off",
    "Turns a vehicle's heating or cooling on or off.",
    "{{if(parameters.action == 'on', 'auto_conditioning_start', 'auto_conditioning_stop')}}",
    {
      fields: [
        select("action", "Action", [
          ["Turn on", "on"],
          ["Turn off", "off"],
        ]),
      ],
    },
  ),
  setTemperature: vehicleCommand("Set a temperature", "Sets a vehicle's cabin temperature.", "set_temps", {
    fields: [
      {
        ...celsius,
        name: "driver_temp",
        label: "Driver temperature (°C)",
        required: true,
        help: "In Celsius, from 15 to 28.",
      },
      {
        ...celsius,
        name: "passenger_temp",
        label: "Passenger temperature (°C)",
        help: "Leave empty to use the driver temperature.",
      },
    ],
    body: {
      driver_temp: "{{parameters.driver_temp}}",
      passenger_temp: "{{ifempty(parameters.passenger_temp, parameters.driver_temp)}}",
    },
  }),
  controlLocks: vehicleCommand(
    "Lock or unlock a vehicle",
    "Locks or unlocks a vehicle's doors. Unlocked doors stay unlocked until something locks them.",
    // Anything but a clear "unlock" locks the doors.
    "{{if(parameters.action == 'unlock', 'door_unlock', 'door_lock')}}",
    {
      fields: [
        select("action", "Action", [
          ["Lock", "lock"],
          ["Unlock", "unlock"],
        ]),
      ],
    },
  ),
  moveTrunk: vehicleCommand(
    "Open or close a trunk",
    "Opens a vehicle's front or rear trunk. A powered rear trunk that is already open closes.",
    "actuate_trunk",
    {
      fields: [
        {
          ...select("which_trunk", "Trunk", [
            ["Front trunk", "front"],
            ["Rear trunk", "rear"],
          ]),
          help: "The front trunk has to be closed by hand.",
        },
      ],
      body: { which_trunk: "{{parameters.which_trunk}}" },
    },
  ),
  moveWindows: vehicleCommand(
    "Vent or close windows",
    "Opens a vehicle's windows slightly, or closes them. Open windows stay open until something closes them.",
    "window_control",
    {
      fields: [
        select("command", "Action", [
          ["Vent", "vent"],
          [
            "Close",
            "close",
            {
              nested: [
                {
                  ...number("lat", "Your latitude"),
                  help: "Some vehicles only close their windows when you are near. Give your position for those.",
                },
                number("lon", "Your longitude"),
              ],
            },
          ],
        ]),
      ],
      body: {
        command: "{{parameters.command}}",
        lat: "{{ifempty(parameters.lat, undefined)}}",
        lon: "{{ifempty(parameters.lon, undefined)}}",
      },
    },
  ),
  wakeVehicle: {
    type: "action",
    crud: "update",
    label: "Wake a vehicle",
    description:
      "Wakes a sleeping vehicle, which costs 20 more credits. Other modules already wake it when they need to.",
    api: {
      url: `${vehiclePath}/wake_up`,
      method: "POST",
      body: {},
      response: { output: { vin: "{{parameters.vin}}", state: "{{body.response.state}}" } },
    },
    parameters: [],
    expect: [{ ...vehicleField, help: "Waking a sleeping vehicle costs 20 more command credits." }],
    interface: [text("vin", "VIN"), text("state", "State")],
    samples: { vin: "5YJ3E1EA7KF000000", state: "online" },
  },
};

export const siteActions: Record<string, Module> = {
  getSiteStatus: {
    type: "action",
    crud: "read",
    label: "Get an energy site status",
    description: "Returns the last power flows, Powerwall charge and grid status Teslemetry received from an energy site.",
    api: {
      url: `${sitePath}/live_status`,
      qs: { use_cache: true },
      response: {
        valid: {
          condition: "{{body.response}}",
          message: "Teslemetry has not received a status from this energy site yet.",
          type: "DataError",
        },
        output: "{{body.response}}",
      },
    },
    parameters: [],
    expect: [siteField],
    interface: [
      number("percentage_charged", "Powerwall charge (%)"),
      number("solar_power", "Solar power (W)"),
      number("battery_power", "Battery power (W)"),
      number("load_power", "Load power (W)"),
      number("grid_power", "Grid power (W)"),
      text("grid_status", "Grid status"),
      text("island_status", "Island status"),
      { name: "timestamp", type: "date", label: "Timestamp" },
    ],
    samples: {
      percentage_charged: 64.2,
      solar_power: 3200,
      battery_power: -1500,
      load_power: 1700,
      grid_power: 0,
      grid_status: "Active",
      island_status: "on_grid",
      timestamp: "2027-01-01T00:00:00Z",
    },
  },
  setBackupReserve: siteSetting(
    "Set a Powerwall reserve",
    "Sets the charge a Powerwall keeps for power cuts.",
    "backup",
    {
      name: "backup_reserve_percent",
      type: "uinteger",
      label: "Backup reserve (%)",
      required: true,
      validate: { min: 0, max: 100 },
      help: "From 0 to 100.",
    },
  ),
  setOperationMode: siteSetting(
    "Set a Powerwall mode",
    "Sets how a Powerwall decides when to charge and discharge.",
    "operation",
    select("default_real_mode", "Mode", [
      ["Self-Powered", "self_consumption"],
      ["Time-Based Control", "autonomous"],
      ["Backup Only", "backup"],
    ]),
  ),
};
