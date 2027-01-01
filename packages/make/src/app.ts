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
  // Make added the ending when the app was created, and keeps the name for good.
  name: "teslemetry-qq49lv",
  version: 1,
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
