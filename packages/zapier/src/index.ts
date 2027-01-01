import { createRequire } from "node:module";
import zapier, { defineApp } from "zapier-platform-core";
import authentication from "./authentication.js";
import { creates } from "./actions.js";
import { addHeaders, requireFreshToken, throwApiError } from "./http.js";
import { siteList, vehicleList } from "./products.js";
import { searches } from "./status.js";
import { eventTriggers } from "./triggers.js";

const { version } = createRequire(import.meta.url)("../package.json") as { version: string };

export default defineApp({
  version,
  platformVersion: zapier.version,
  authentication,
  beforeRequest: [requireFreshToken, addHeaders],
  afterResponse: [throwApiError],
  triggers: { ...eventTriggers, [vehicleList.key]: vehicleList, [siteList.key]: siteList },
  creates,
  searches,
});
