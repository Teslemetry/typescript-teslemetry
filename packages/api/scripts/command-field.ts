// Turns one request body property of the public spec into a catalog field. Kept
// apart from the generator, which fetches the spec and writes a file on import.

import type { CommandField, CommandFieldOption } from "../src/commands.js";

const SENSITIVE = /pin|password/i;

/** The values a schema lists, from `enum` or a single `const`. */
function listed(schema: any): unknown[] | undefined {
  return schema.const !== undefined ? [schema.const] : schema.enum;
}

/** A number-or-string schema as one option per type, or undefined for any other schema. */
function numberOrString(schema: any): CommandFieldOption[] | undefined {
  const branches: any[] | undefined =
    schema.oneOf ??
    schema.anyOf ??
    (Array.isArray(schema.type)
      ? schema.type.map((type: string) => ({
          ...schema,
          type,
          enum: schema.enum?.filter((value: unknown) => (typeof value === "string") === (type === "string")),
        }))
      : undefined);
  if (!branches) return;

  const byType: Record<string, any[]> = { number: [], string: [] };
  for (const branch of branches) {
    const type = branch.type ?? typeof listed(branch)?.[0];
    const group = byType[type === "integer" ? "number" : type];
    if (!group) return;
    group.push(branch);
  }
  if (!byType.number.length || !byType.string.length) return;

  return (["number", "string"] as const).map((type) => {
    const group = byType[type];
    const option: CommandFieldOption = { type };
    if (type === "number") {
      if (group.every((b) => b.type === "integer" || listed(b)?.every(Number.isInteger))) option.integer = true;
      // Several ranges have no single minimum and maximum to state.
      if (group.length === 1) {
        if (group[0].minimum !== undefined) option.min = group[0].minimum;
        if (group[0].maximum !== undefined) option.max = group[0].maximum;
      }
    }
    // One branch without a list takes any value of the type.
    if (group.every(listed)) option.enum = group.flatMap((b) => listed(b)!.map(String));
    return option;
  });
}

export function field(name: string, schema: any, required: boolean): CommandField {
  const out: CommandField = { name };
  switch (schema.type) {
    case "integer":
      out.type = "number";
      out.integer = true;
      break;
    case "number":
    case "string":
    case "boolean":
      out.type = schema.type;
      break;
    case "object":
      out.type = "object";
      break;
    case "array":
      out.type = "object";
      out.isArray = true;
      break;
    default: {
      const options = numberOrString(schema);
      if (options) out.anyOf = options;
    }
  }
  if (!out.anyOf) {
    if (schema.minimum !== undefined) out.min = schema.minimum;
    if (schema.maximum !== undefined) out.max = schema.maximum;
    if (schema.enum) out.enum = schema.enum.map(String);
  }
  if (required) out.required = true;
  if (schema.default !== undefined) out.default = schema.default;
  if (schema.description) out.description = schema.description;
  if (SENSITIVE.test(name)) out.sensitive = true;
  return out;
}
