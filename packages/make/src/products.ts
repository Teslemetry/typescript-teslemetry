import type { Field, Rpc } from "./types.js";

/** Lists the account's products that have `id`, as options of a select field. */
const products = (label: string, id: string, name: string): Rpc => ({
  label,
  parameters: [],
  api: {
    url: "/api/1/products",
    response: {
      limit: 500,
      iterate: { container: "{{body.response}}", condition: `{{item.${id}}}` },
      output: {
        label: `{{if(item.${name}, item.${name} + ' (' + item.${id} + ')', item.${id})}}`,
        value: `{{item.${id}}}`,
      },
    },
    // The list holds Tesla's access tokens for each vehicle.
    log: { sanitize: ["request.headers.authorization", "response.body"] },
  },
});

export const rpcs: Record<string, Rpc> = {
  listVehicles: products("List vehicles", "vin", "display_name"),
  listSites: products("List energy sites", "energy_site_id", "site_name"),
};

export const vehicleField: Field = {
  name: "vin",
  type: "select",
  label: "Vehicle",
  required: true,
  options: "rpc://listVehicles",
};

export const siteField: Field = {
  name: "site_id",
  type: "select",
  label: "Energy site",
  required: true,
  options: "rpc://listSites",
};
