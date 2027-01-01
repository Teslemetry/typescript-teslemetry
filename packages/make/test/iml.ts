// Runs the few parts of Make's expression language that the app's checks use.
// Make's language is close to JavaScript, and `replace` reads a text between
// slashes as a regular expression.

import { createHash } from "node:crypto";

const functions = {
  contains: (text: string, part: string) => text.includes(part),
  ifempty: (value: unknown, other: unknown) => (value === undefined || value === null || value === "" ? other : value),
  createJSON: (value: unknown) => JSON.stringify(value),
  length: (text: string) => text.length,
  lower: (text: string) => text.toLowerCase(),
  parseJSON: (text: string) => JSON.parse(text),
  sha256: (text: string, encoding: "base64") => createHash("sha256").update(text).digest(encoding),
  upper: (text: string) => text.toUpperCase(),
  replace: (text: string, search: string, value: string) => {
    const regex = /^\/(.*)\/([gim]*)$/.exec(search);
    return text.replace(regex ? new RegExp(regex[1], regex[2]) : search, value);
  },
};

/** The value of a text that is one `{{expression}}`. */
export function evaluate(text: string, variables: Record<string, unknown>): unknown {
  const expression = /^\{\{(.*)\}\}$/s.exec(text)?.[1];
  if (expression === undefined) return text;
  const scope = { ...functions, ...variables };
  // `if` is a word of JavaScript.
  const source = expression.replaceAll("==", "===").replaceAll("!=", "!==").replaceAll(/\bif\(/g, "if_(");
  return new Function(...Object.keys(scope), "if_", `return ${source};`)(
    ...Object.values(scope),
    (condition: unknown, yes: unknown, no: unknown) => (condition ? yes : no),
  );
}
