import type { TestContext } from "node:test";
import { VEHICLE_COMMANDS } from "@teslemetry/api";

/** For one test, gives navigation_gps_request the catalog field of an order that is a number or a name. */
export function acceptOrderNames(t: TestContext) {
  const { fields } = VEHICLE_COMMANDS.navigation_gps_request;
  const index = fields.findIndex(({ name }) => name === "order");
  const original = fields[index];
  fields[index] = {
    name: "order",
    anyOf: [
      { type: "number", integer: true, enum: ["0", "1", "2", "3"] },
      { type: "string", enum: ["replace", "prepend", "append"] },
    ],
    required: true,
  };
  t.after(() => {
    fields[index] = original;
  });
}
