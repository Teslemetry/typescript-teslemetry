import type { Bundle, Search, ZObject } from "zapier-platform-core";
import { siteField, sitePath, vehicleField, vehiclePath } from "./products.js";

type Status = Record<string, unknown>;

const vehicleTelemetry = {
  key: "vehicle_telemetry",
  noun: "Vehicle",
  display: {
    label: "Get Vehicle Telemetry",
    description: "Gets the latest values a vehicle has streamed to Teslemetry, without waking it.",
  },
  operation: {
    inputFields: [
      {
        ...vehicleField,
        helpText: "Uses no command credits. Returns only the fields the vehicle streams, which you choose in the Teslemetry console.",
      },
    ],
    perform: async (z: ZObject, { inputData }: Bundle) => {
      const { data } = await z.request<{ response: Status | null }>({
        url: `${vehiclePath(inputData.vin)}/telemetry`,
        // Every topic would include vehicle_data, which holds Tesla's access tokens.
        params: { topics: "state;data;connectivity" },
      });
      if (!data.response) return [];
      const { state, data: fields, connectivity } = data.response;
      return [{ id: String(inputData.vin), vin: inputData.vin, state, data: fields, connectivity }];
    },
    sample: {
      id: "5YJ3E1EA7KF000000",
      vin: "5YJ3E1EA7KF000000",
      state: { value: "online", createdAt: "2027-01-01T00:00:00.000Z" },
      data: {
        BatteryLevel: { value: 72, createdAt: "2027-01-01T00:00:00.000Z" },
        DetailedChargeState: { value: "DetailedChargeStateDisconnected", createdAt: "2027-01-01T00:00:00.000Z" },
        Locked: { value: true, createdAt: "2027-01-01T00:00:00.000Z" },
      },
    },
  },
} satisfies Search;

// The key stays from before the step was renamed, because Zaps hold it.
// `use_cache` lets Teslemetry answer from the copy it holds. For an online
// vehicle whose copy is 20 minutes old or more, it still asks Tesla and charges.
const vehicleData = {
  key: "vehicle_status",
  noun: "Vehicle",
  display: {
    label: "Get Legacy Vehicle Data",
    description: "Gets data from a vehicle that cannot stream, without waking it. Can use command credits. For other vehicles, use Get Vehicle Telemetry.",
  },
  operation: {
    inputFields: [
      {
        ...vehicleField,
        helpText:
          "Uses up to 2 command credits. Free if Teslemetry's copy is under 20 minutes old or the vehicle is not online.",
      },
    ],
    perform: async (z: ZObject, { inputData }: Bundle) => {
      const { data } = await z.request<{ response: Status | null }>({
        url: `${vehiclePath(inputData.vin)}/vehicle_data`,
        params: { use_cache: true },
      });
      if (!data.response) return [];
      // Tesla's per-vehicle access tokens do not belong in a Zap's history.
      const { tokens: _tokens, backseat_token: _backseat, ...status } = data.response;
      return [{ ...status, id: String(inputData.vin) }];
    },
    sample: {
      id: "5YJ3E1EA7KF000000",
      vin: "5YJ3E1EA7KF000000",
      display_name: "Model 3",
      state: "online",
      charge_state: { battery_level: 72, charge_limit_soc: 80, charging_state: "Disconnected" },
      climate_state: { inside_temp: 21.5, outside_temp: 18, is_climate_on: false },
      vehicle_state: { locked: true, odometer: 12345.6 },
    },
  },
} satisfies Search;

const siteStatus = {
  key: "site_status",
  noun: "Energy Site",
  display: {
    label: "Get Energy Site Status",
    description: "Gets the last power flows, Powerwall charge and grid status Teslemetry received from an energy site.",
  },
  operation: {
    inputFields: [siteField],
    perform: async (z: ZObject, { inputData }: Bundle) => {
      const { data } = await z.request<{ response: Status | null }>({
        url: `${sitePath(inputData.site_id)}/live_status`,
        params: { use_cache: true },
      });
      return data.response ? [{ ...data.response, id: String(inputData.site_id) }] : [];
    },
    sample: {
      id: "1234567890",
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
} satisfies Search;

export const searches = {
  [vehicleTelemetry.key]: vehicleTelemetry,
  [vehicleData.key]: vehicleData,
  [siteStatus.key]: siteStatus,
};
