import type { CommandField, CommandFieldOption, CommandSpec, Teslemetry } from "@teslemetry/api";
import type { Node, NodeAPI, NodeCredentials } from "node-red";
import type { Msg } from "./types";
import { validateParameters, ValidationRules } from "./validation";

/** The limits `value` is checked against. In a number-or-string field, text that reads as a number counts as one. */
function optionFor(field: CommandField, value: unknown): CommandField | CommandFieldOption {
  if (!field.anyOf) return field;
  const numeric =
    typeof value === "number" ||
    (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)));
  return field.anyOf.find(({ type }) => type === (numeric ? "number" : "string")) ?? field;
}

/** Validates `args` against a catalog command's fields and returns the request body:
 *  only the command's own fields, with numbers and strings coerced to the field's type. */
export function catalogBody(spec: CommandSpec, args: unknown): Record<string, unknown> {
  const raw =
    args && typeof args === "object" && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : {};
  const input: Record<string, unknown> = {};
  const rules: ValidationRules = {};
  for (const field of spec.fields) {
    const value = raw[field.name];
    const option = optionFor(field, value);
    if (value !== undefined && value !== null && value !== "") {
      if (option.type === "number" && typeof value === "string") input[field.name] = Number(value);
      else if (option.type === "string" && typeof value === "number") input[field.name] = String(value);
      else input[field.name] = value;
    }
    rules[field.name] = {
      required: field.required,
      type: option.type,
      min: option.min,
      max: option.max,
      integer: option.integer,
      isArray: field.isArray,
      allowedValues: option.enum,
      sensitive: field.sensitive,
    };
  }
  validateParameters(input, rules);
  return input;
}

/** Sends a catalog command through the SDK's HTTP client and returns the API's `response`. */
export async function sendCatalogCommand(
  teslemetry: Teslemetry,
  spec: CommandSpec,
  path: Record<string, string | number>,
  args: unknown,
): Promise<{ response?: any }> {
  const hasBody = spec.method === "POST" && spec.fields.length > 0;
  const { data } = await teslemetry.client.request<{ response?: any }, unknown, true>({
    method: spec.method,
    url: spec.path,
    path,
    security: [{ scheme: "bearer", type: "http" }],
    ...(hasBody && {
      body: catalogBody(spec, args),
      headers: { "Content-Type": "application/json" },
    }),
  });
  return data;
}

/** The command fields kept as Node-RED credentials when typed into a node. The
 *  editor files repeat this list, because Node-RED reads it on both sides. */
export const SECRET_CREDENTIALS: NodeCredentials<CommandSecrets> = {
  pin: { type: "password" },
  password: { type: "password" },
};

/** Each is absent until one is typed into the node. */
export interface CommandSecrets {
  pin: string | undefined;
  password: string | undefined;
}

/** A command field set in the editor: a typedInput type and value. Type "cred"
 *  has no value here: it is in the node's credential of the field's name. */
export interface CommandArg {
  type: string;
  value: string;
}

/** The command's arguments: `msg.payload`, overlaid with each field set in the node. */
export async function resolveArgs(
  RED: NodeAPI,
  node: Node<CommandSecrets>,
  msg: Msg,
  args: Record<string, CommandArg> | undefined,
): Promise<Record<string, unknown>> {
  const payload = msg.payload;
  const out: Record<string, unknown> =
    payload && typeof payload === "object" && !Array.isArray(payload) ? { ...payload } : {};
  for (const [name, { type, value }] of Object.entries(args ?? {})) {
    if (type === "cred") {
      const secret = node.credentials?.[name as keyof CommandSecrets];
      // Exports, imports and copies leave credentials behind. Sending without
      // the PIN could still run a command whose PIN is optional.
      if (!secret) {
        throw new Error(`The ${name} saved in this node is missing; open the node and type it again`);
      }
      out[name] = secret;
      continue;
    }
    if (value === "") continue;
    const resolved = await new Promise<unknown>((resolve, reject) =>
      RED.util.evaluateNodeProperty(value, type, node, msg, (err, result) =>
        err ? reject(err) : resolve(result),
      ),
    );
    if (resolved !== undefined) out[name] = resolved;
  }
  return out;
}
