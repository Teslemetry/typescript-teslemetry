import { test } from "node:test";
import assert from "node:assert/strict";
import { field } from "../scripts/command-field.js";

// Intent of every test here: a field that takes a number or a string keeps the
// types and values the public spec gives it, so integrations can send each one
// in the right type.

const ORDER = {
  name: "order",
  anyOf: [
    { type: "number", integer: true, enum: ["0", "1", "2", "3"] },
    { type: "string", enum: ["replace", "prepend", "append"] },
  ],
  required: true,
};

test("a navigation order given as titled values keeps its numbers and its names", () => {
  const schema = {
    type: ["integer", "string"],
    oneOf: [
      { const: 0, title: "Replace (0)" },
      { const: 1, title: "Replace (1)" },
      { const: 2, title: "Next stop (2)" },
      { const: 3, title: "Last stop (3)" },
      { const: "replace", title: "Replace" },
      { const: "prepend", title: "Next stop" },
      { const: "append", title: "Last stop" },
    ],
  };
  assert.deepEqual(field("order", schema, true), ORDER);
});

test("a navigation order given as one list under two types keeps its numbers and its names", () => {
  const schema = { type: ["integer", "string"], enum: [0, 1, 2, 3, "replace", "prepend", "append"] };
  assert.deepEqual(field("order", schema, true), ORDER);
});

test("the charge schedule's days keep the number's range and accept any text", () => {
  // As the public spec serves add_charge_schedule.
  const schema = { oneOf: [{ type: "string" }, { type: "number", minimum: 1, maximum: 127 }] };
  assert.deepEqual(field("days_of_week", schema, true), {
    name: "days_of_week",
    anyOf: [{ type: "number", min: 1, max: 127 }, { type: "string" }],
    required: true,
  });
});

test("a field that also takes an object still takes any JSON value", () => {
  // As the public spec serves navigation_request.
  const text = "android.intent.extra.TEXT";
  const schema = {
    anyOf: [
      { type: "string" },
      { type: "object", properties: { [text]: { type: "string" } }, required: [text] },
    ],
  };
  assert.deepEqual(field("value", schema, true), { name: "value", required: true });
});
