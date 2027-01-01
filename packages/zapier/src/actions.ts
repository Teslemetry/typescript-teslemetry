import type { Bundle, Create, PlainInputField, ZObject } from "zapier-platform-core";
import { siteField, sitePath, vehicleField, vehiclePath } from "./products.js";

type Input = Bundle["inputData"];

const CREDITS = "Uses 1 command credit, and 20 more if the vehicle is asleep and has to be woken.";

// A command the vehicle did not carry out still answers HTTP 200, with
// `result: false` and a reason. These reasons mean the vehicle is already in
// the requested state, so they are not failures.
const ALREADY_DONE = ["already_set", "not_charging", "requested"];

type Command = {
  key: string;
  label: string;
  description: string;
  /** The command's route under /command/. */
  command: string;
  fields?: PlainInputField[];
  body?: (input: Input, z: ZObject) => Record<string, unknown>;
};

const optionalNumber = (value: unknown) => (value === undefined || value === null || value === "" ? undefined : Number(value));

/** A temperature the vehicle accepts: it would take 70 meant as Fahrenheit for its hottest setting. */
function celsius(value: number, z: ZObject): number {
  if (value >= 15 && value <= 28) return value;
  throw new z.errors.Error("Give the temperature in Celsius, from 15 to 28.", "invalid_temperature");
}

const COMMANDS: Command[] = [
  {
    key: "start_charging",
    label: "Start Charging",
    description: "Starts charging a vehicle that is plugged in.",
    command: "charge_start",
  },
  {
    key: "stop_charging",
    label: "Stop Charging",
    description: "Stops charging a vehicle.",
    command: "charge_stop",
  },
  {
    key: "set_charge_limit",
    label: "Set Charge Limit",
    description: "Sets the level a vehicle charges to.",
    command: "set_charge_limit",
    fields: [
      { key: "percent", label: "Charge Limit (%)", type: "integer", required: true, helpText: "From 50 to 100." },
    ],
    body: (input) => ({ percent: Number(input.percent) }),
  },
  {
    key: "climate_on",
    label: "Turn Climate On",
    description: "Turns on a vehicle's heating or cooling.",
    command: "auto_conditioning_start",
  },
  {
    key: "climate_off",
    label: "Turn Climate Off",
    description: "Turns off a vehicle's heating or cooling.",
    command: "auto_conditioning_stop",
  },
  {
    key: "set_temperature",
    label: "Set Temperature",
    description: "Sets a vehicle's cabin temperature.",
    command: "set_temps",
    fields: [
      {
        key: "driver_temp",
        label: "Driver Temperature (°C)",
        type: "number",
        required: true,
        helpText: "In Celsius, from 15 to 28.",
      },
      {
        key: "passenger_temp",
        label: "Passenger Temperature (°C)",
        type: "number",
        required: false,
        helpText: "Leave empty to use the driver temperature.",
      },
    ],
    body: (input, z) => {
      const driver = celsius(Number(input.driver_temp), z);
      return { driver_temp: driver, passenger_temp: celsius(optionalNumber(input.passenger_temp) ?? driver, z) };
    },
  },
  { key: "lock", label: "Lock Vehicle", description: "Locks a vehicle's doors.", command: "door_lock" },
  {
    key: "unlock",
    label: "Unlock Vehicle",
    description: "Unlocks a vehicle's doors. They stay unlocked until something locks them.",
    command: "door_unlock",
  },
  {
    key: "open_front_trunk",
    label: "Open Front Trunk",
    description: "Opens a vehicle's front trunk, which has to be closed by hand.",
    command: "actuate_trunk",
    body: () => ({ which_trunk: "front" }),
  },
  {
    key: "move_rear_trunk",
    label: "Open or Close Rear Trunk",
    description: "Opens a vehicle's rear trunk. A powered rear trunk that is already open closes.",
    command: "actuate_trunk",
    body: () => ({ which_trunk: "rear" }),
  },
  {
    key: "vent_windows",
    label: "Vent Windows",
    description: "Opens a vehicle's windows slightly. They stay open until something closes them.",
    command: "window_control",
    body: () => ({ command: "vent" }),
  },
  {
    key: "close_windows",
    label: "Close Windows",
    description: "Closes a vehicle's windows.",
    command: "window_control",
    fields: [
      {
        key: "lat",
        label: "Your Latitude",
        type: "number",
        required: false,
        helpText: "Some vehicles only close their windows when you are near. Give your position for those.",
      },
      { key: "lon", label: "Your Longitude", type: "number", required: false },
    ],
    body: (input) => ({ command: "close", lat: optionalNumber(input.lat), lon: optionalNumber(input.lon) }),
  },
];

function commandAction({ key, label, description, command, fields = [], body }: Command): Create {
  return {
    key,
    noun: "Vehicle",
    display: { label, description },
    operation: {
      inputFields: [{ ...vehicleField, helpText: CREDITS }, ...fields],
      perform: async (z: ZObject, { inputData }: Bundle) => {
        const { data } = await z.request<{ response?: { result?: boolean; reason?: string } }>({
          url: `${vehiclePath(inputData.vin)}/command/${command}`,
          method: "POST",
          body: body?.(inputData, z) ?? {},
        });
        const { result, reason = "" } = data.response ?? {};
        if (result === false && !ALREADY_DONE.includes(reason)) {
          throw new z.errors.Error(
            reason ? `The vehicle refused the command: ${reason}` : "The vehicle refused the command and gave no reason.",
            "command_refused",
          );
        }
        return { vin: inputData.vin, result: true, reason };
      },
      sample: { vin: "5YJ3E1EA7KF000000", result: true, reason: "" },
    },
  };
}

const wakeUp: Create = {
  key: "wake_up",
  noun: "Vehicle",
  display: {
    label: "Wake Vehicle",
    description: "Wakes a sleeping vehicle, which costs 20 more credits. Other actions already wake it when needed.",
  },
  operation: {
    inputFields: [{ ...vehicleField, helpText: "Waking a sleeping vehicle costs 20 more command credits." }],
    perform: async (z: ZObject, { inputData }: Bundle) => {
      const { data } = await z.request<{ response?: { state?: string } }>({
        url: `${vehiclePath(inputData.vin)}/wake_up`,
        method: "POST",
      });
      return { vin: inputData.vin, state: data.response?.state };
    },
    sample: { vin: "5YJ3E1EA7KF000000", state: "online" },
  },
};

/** Changes one setting of an energy site. */
function siteAction(
  key: string,
  label: string,
  description: string,
  route: string,
  field: PlainInputField,
  value: (input: unknown) => unknown,
): Create {
  return {
    key,
    noun: "Energy Site",
    display: { label, description },
    operation: {
      inputFields: [siteField, field],
      perform: async (z: ZObject, { inputData }: Bundle) => {
        const { data } = await z.request<{ response?: { message?: string } }>({
          url: `${sitePath(inputData.site_id)}/${route}`,
          method: "POST",
          body: { [field.key]: value(inputData[field.key]) },
        });
        return { site_id: inputData.site_id, message: data.response?.message };
      },
      sample: { site_id: 1234567890, message: "Updated" },
    },
  };
}

const ACTIONS: Create[] = [
  ...COMMANDS.map(commandAction),
  wakeUp,
  siteAction(
    "set_backup_reserve",
    "Set Powerwall Reserve",
    "Sets the charge a Powerwall keeps for power cuts.",
    "backup",
    {
      key: "backup_reserve_percent",
      label: "Backup Reserve (%)",
      type: "integer",
      required: true,
      helpText: "From 0 to 100.",
    },
    Number,
  ),
  siteAction(
    "set_operation_mode",
    "Set Powerwall Mode",
    "Sets how a Powerwall decides when to charge and discharge.",
    "operation",
    {
      key: "default_real_mode",
      label: "Mode",
      type: "string",
      required: true,
      choices: [
        { value: "self_consumption", sample: "self_consumption", label: "Self-Powered" },
        { value: "autonomous", sample: "autonomous", label: "Time-Based Control" },
        { value: "backup", sample: "backup", label: "Backup Only" },
      ],
    },
    String,
  ),
];

export const creates = Object.fromEntries(ACTIONS.map((action) => [action.key, action]));
