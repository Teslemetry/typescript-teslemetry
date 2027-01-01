import { siteActions, vehicleActions } from "./actions.js";
import { makeApiCall } from "./api-call.js";
import { connection } from "./connection.js";
import { triggers, webhooks } from "./events.js";
import { base } from "./http.js";
import { rpcs } from "./products.js";
import type { Module } from "./types.js";

const modules: Record<string, Module> = { ...triggers, ...vehicleActions, ...siteActions, makeApiCall };

/** The whole Make app. scripts/upload.ts sends it to Make. */
export const app = {
  name: "teslemetry",
  version: 1,
  label: "Teslemetry",
  description: "Start scenarios from Tesla vehicle and Powerwall events, and control both.",
  theme: "#cc0000",
  base,
  connection,
  rpcs,
  webhooks,
  modules,
  // Make refuses groups that leave a module out.
  groups: [
    { label: "Triggers", modules: Object.keys(triggers) },
    { label: "Vehicles", modules: Object.keys(vehicleActions) },
    { label: "Energy sites", modules: Object.keys(siteActions) },
    { label: "Other", modules: ["makeApiCall"] },
  ],
};
