import type { Bundle, Search, ZObject } from "zapier-platform-core";
import { siteField, sitePath, vehicleField, vehiclePath } from "./products.js";

type Status = Record<string, unknown>;

// `use_cache` lets Teslemetry answer from the copy it holds. For an online
// vehicle whose copy is 20 minutes old or more, it still asks Tesla and charges.
const vehicleStatus = {
  key: "vehicle_status",
  noun: "Vehicle",
  display: {
    label: "Get Vehicle Status",
    description: "Gets a vehicle's status without waking it. Can use command credits.",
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

export const searches = { [vehicleStatus.key]: vehicleStatus, [siteStatus.key]: siteStatus };
