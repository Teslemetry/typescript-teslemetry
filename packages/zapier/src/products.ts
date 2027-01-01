import type { PlainInputField, Trigger, ZObject } from "zapier-platform-core";
import { API } from "./http.js";

type Product = { vin?: string; display_name?: string; energy_site_id?: number; site_name?: string };

async function products(z: ZObject): Promise<Product[]> {
  const { data } = await z.request<{ response: Product[] | null }>(`${API}/api/1/products`);
  return data.response ?? [];
}

const named = (id: string | number, name?: string) => ({ id, name: name ? `${name} (${id})` : String(id) });

// Zapier fills a dropdown from a trigger, which these two hide from customers.
export const vehicleList = {
  key: "vehicle_list",
  noun: "Vehicle",
  display: {
    label: "List Vehicles",
    description: "Triggers when the vehicle dropdown is opened.",
    hidden: true,
  },
  operation: {
    perform: async (z: ZObject) =>
      (await products(z)).flatMap(({ vin, display_name }) => (vin ? [named(vin, display_name)] : [])),
    sample: { id: "5YJ3E1EA7KF000000", name: "Model 3 (5YJ3E1EA7KF000000)" },
  },
} satisfies Trigger;

export const siteList = {
  key: "site_list",
  noun: "Energy Site",
  display: {
    label: "List Energy Sites",
    description: "Triggers when the energy site dropdown is opened.",
    hidden: true,
  },
  operation: {
    perform: async (z: ZObject) =>
      (await products(z)).flatMap(({ energy_site_id, site_name }) =>
        energy_site_id ? [named(energy_site_id, site_name)] : [],
      ),
    sample: { id: 1234567890, name: "Home (1234567890)" },
  },
} satisfies Trigger;

export const vehicleField = {
  key: "vin",
  label: "Vehicle",
  type: "string",
  required: true,
  dynamic: "vehicle_list.id.name",
} satisfies PlainInputField;

export const siteField = {
  key: "site_id",
  label: "Energy Site",
  type: "integer",
  required: true,
  dynamic: "site_list.id.name",
} satisfies PlainInputField;

export const vehiclePath = (vin: unknown) => `${API}/api/1/vehicles/${encodeURIComponent(String(vin))}`;
export const sitePath = (siteId: unknown) => `${API}/api/1/energy_sites/${encodeURIComponent(String(siteId))}`;
