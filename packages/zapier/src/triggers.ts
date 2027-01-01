import type { Bundle, PlainInputField, Trigger, ZObject } from "zapier-platform-core";
import { API, apiError, errorCode } from "./http.js";
import { siteField, vehicleField } from "./products.js";

type Event = {
  /** Trigger key and the API's event name. */
  key: string;
  label: string;
  description: string;
  /** The streamed field the API reads a vehicle's event from; an energy site's event has none. */
  field?: string;
  /** Whether the event compares with a percentage. */
  level?: boolean;
  help?: string;
};

const CHARGE_HELP = "This can happen more than once while the vehicle stays plugged in, such as when it tops up.";
const HOME_HELP =
  "Home is the home saved in the vehicle's active driver profile, so changing drivers can also start this Zap.";
const GRID_HELP =
  "A power cut that also cuts the site's internet is reported late or not at all. Choosing to go off-grid does not count.";

const EVENTS: Event[] = [
  {
    key: "plugged_in",
    label: "Vehicle Plugged In",
    description: "Triggers when a charge cable is plugged in to the vehicle.",
    field: "DetailedChargeState",
  },
  {
    key: "charging_started",
    label: "Charging Started",
    description: "Triggers when the vehicle starts charging.",
    field: "DetailedChargeState",
    help: CHARGE_HELP,
  },
  {
    key: "charging_finished",
    label: "Charging Finished",
    description: "Triggers when the vehicle has charged to its limit.",
    field: "DetailedChargeState",
    help: CHARGE_HELP,
  },
  {
    key: "charging_stopped",
    label: "Charging Stopped",
    description: "Triggers when charging stops before its limit because it is stopped, unplugged or loses power.",
    field: "DetailedChargeState",
    help: CHARGE_HELP,
  },
  {
    key: "battery_below",
    label: "Vehicle Battery Below Level",
    description: "Triggers when the vehicle's battery falls below a level you choose.",
    field: "BatteryLevel",
    level: true,
  },
  {
    key: "arrived_home",
    label: "Vehicle Arrived Home",
    description: "Triggers when the vehicle arrives home.",
    field: "LocatedAtHome",
    help: HOME_HELP,
  },
  {
    key: "left_home",
    label: "Vehicle Left Home",
    description: "Triggers when the vehicle leaves home.",
    field: "LocatedAtHome",
    help: HOME_HELP,
  },
  {
    key: "grid_lost",
    label: "Grid Lost",
    description: "Triggers when an energy site loses the grid in a power cut.",
    help: GRID_HELP,
  },
  {
    key: "grid_restored",
    label: "Grid Restored",
    description: "Triggers when the grid returns after a power cut.",
    help: GRID_HELP,
  },
  {
    key: "powerwall_above",
    label: "Powerwall Above Level",
    description: "Triggers when a Powerwall's charge rises above a level you choose.",
    level: true,
  },
  {
    key: "powerwall_below",
    label: "Powerwall Below Level",
    description: "Triggers when a Powerwall's charge falls below a level you choose.",
    level: true,
  },
];

const STREAMING_HELP =
  "Turning on this Zap adds the data it needs to the vehicle's Teslemetry streaming settings, if it is missing. It stays there when you turn the Zap off.";

/** The event, its vehicle or energy site and its level, as the API names them. */
function subject(event: Event, { inputData }: Bundle) {
  return {
    event: event.key,
    ...(event.field ? { vin: String(inputData.vin) } : { site_id: Number(inputData.site_id) }),
    ...(event.level ? { level: Number(inputData.level) } : {}),
  };
}

const SKIPPED: Record<string, string> = {
  missing_key: "Teslemetry's virtual key is not on the vehicle. Add it in the Teslemetry console, then try again.",
  unsupported_hardware: "This vehicle's hardware does not support streaming.",
  unsupported_firmware: "This vehicle's software is too old to stream. Update the vehicle, then try again.",
  max_configs: "The vehicle already streams to as many apps as it allows. Remove one, then try again.",
};

/**
 * Adds a field to the customer's streaming settings of a vehicle. A null value
 * keeps the interval of a field that is already there. The API answers 200 also
 * when it skipped the vehicle or ignored the field, and says so in the body.
 */
async function streamField(z: ZObject, vin: string, field: string) {
  const { data } = await z.request<{ skipped_vehicles?: Record<string, string[]>; ignoredFields?: string[] }>({
    url: `${API}/api/config/${encodeURIComponent(vin)}`,
    method: "PATCH",
    body: { fields: { [field]: null } },
  });
  const skipped = Object.entries(data.skipped_vehicles ?? {}).find(([, vins]) => vins?.length);
  if (skipped) {
    const [reason] = skipped;
    throw new z.errors.Error(SKIPPED[reason] ?? `The vehicle cannot stream: ${reason}`, reason);
  }
  if (data.ignoredFields?.includes(field)) {
    throw new z.errors.Error(
      `This trigger needs ${field}, which the vehicle or its Tesla permissions do not allow Teslemetry to stream.`,
      "ignored_field",
    );
  }
}

async function subscribe(event: Event, z: ZObject, bundle: Bundle) {
  const create = () =>
    z.request<{ response: { id: string } }>({
      url: `${API}/api/events`,
      method: "POST",
      body: { ...subject(event, bundle), url: bundle.targetUrl },
      skipThrowForStatus: true,
    });
  let response = await create();
  if (event.field && errorCode(response) === "field_not_streamed") {
    await streamField(z, String(bundle.inputData.vin), event.field);
    response = await create();
  }
  if (response.status >= 400) throw apiError(z, response);
  return response.data.response;
}

/** Zapier retries this when an answer is lost, so a subscription that is already gone counts as removed. */
async function unsubscribe(z: ZObject, bundle: Bundle) {
  const response = await z.request({
    url: `${API}/api/events/${encodeURIComponent(String(bundle.subscribeData?.id))}`,
    method: "DELETE",
    skipThrowForStatus: true,
  });
  if (response.status >= 400 && response.status !== 404) throw apiError(z, response);
  return {};
}

async function sampleEvent(event: Event, z: ZObject, bundle: Bundle) {
  const { data } = await z.request<{ response: { id: string }[] }>({
    url: `${API}/api/events/sample`,
    params: subject(event, bundle),
  });
  return data.response;
}

function trigger(event: Event): Trigger {
  const inputFields: PlainInputField[] = [event.field ? vehicleField : siteField];
  // Zapier hides a field's own help behind an icon, and shows a copy field in the open.
  const about = [event.field && STREAMING_HELP, event.help].filter(Boolean).join("\n\n");
  if (about) inputFields.push({ key: "about", type: "copy", helpText: about });
  if (event.level) {
    inputFields.push({
      key: "level",
      label: "Level (%)",
      type: "integer",
      required: true,
      helpText: "From 1 to 99. The Zap starts again only after the charge has moved 1 point back past this level.",
    });
  }
  return {
    key: event.key,
    noun: "Event",
    display: { label: event.label, description: event.description },
    operation: {
      type: "hook",
      inputFields,
      performSubscribe: (z: ZObject, bundle: Bundle) => subscribe(event, z, bundle),
      performUnsubscribe: unsubscribe,
      perform: (_z: ZObject, bundle: Bundle) => [bundle.cleanedRequest as { id: string }],
      performList: (z: ZObject, bundle: Bundle) => sampleEvent(event, z, bundle),
      sample: {
        id: "sample",
        event: event.key,
        created_at: "2027-01-01T00:00:00.000Z",
        ...(event.field ? { vin: "5YJ3E1EA7KF000000", name: "Model 3" } : { site_id: 1234567890, name: "Home" }),
        ...(event.level ? { level: 50, value: event.key === "powerwall_above" ? 51 : 49 } : {}),
      },
    },
  };
}

export const eventTriggers = Object.fromEntries(EVENTS.map((event) => [event.key, trigger(event)]));
