/** The nodes' input validation belongs in this file, not in each node. */

export interface ValidationRule {
  required?: boolean;
  type?: "number" | "string" | "boolean" | "object";
  min?: number;
  max?: number;
  allowedValues?: string[];
  integer?: boolean;
  /** Only meaningful with type: "object" - whether the value must be an array (true) or a plain object (false/omitted). */
  isArray?: boolean;
  /** Never echo this parameter's actual value in a thrown validation error (PINs, passwords). */
  sensitive?: boolean;
}

export interface ValidationRules {
  [key: string]: ValidationRule;
}

const REDACTED = "[redacted]";

/**
 * Checks `msg` against `rules` and throws one error naming every problem.
 * @returns A copy of `msg` whose "number" parameters are numbers, with blank
 * ones left out. Send these values: `msg` itself keeps the text it came with,
 * because a Catch node receives it as it was sent in.
 */
export function validateParameters(msg: any, rules: ValidationRules): Record<string, any> {
  const errors: string[] = [];
  const valid: Record<string, any> = { ...msg };

  for (const [paramName, rule] of Object.entries(rules)) {
    const value = msg[paramName];
    const displayValue = rule.sensitive ? REDACTED : value;

    // Check if required parameter is missing
    if (
      rule.required &&
      (value === undefined || value === null || value === "")
    ) {
      errors.push(`Required parameter '${paramName}' is missing`);
      continue;
    }

    // Skip validation if parameter is not provided and not required
    if (value === undefined || value === null || value === "") {
      if (rule.type === "number") delete valid[paramName];
      continue;
    }

    // Type validation
    if (rule.type === "number") {
      // Number() reads blank text, false and [] as 0, which would be sent as a real setting.
      const numeric =
        typeof value === "number" || (typeof value === "string" && value.trim() !== "");
      const numValue = numeric ? Number(value) : NaN;
      if (!Number.isFinite(numValue)) {
        errors.push(
          `Parameter '${paramName}' must be a valid number, got '${displayValue}'`,
        );
        continue;
      }
      valid[paramName] = numValue;

      // Integer validation
      if (rule.integer && !Number.isInteger(numValue)) {
        errors.push(
          `Parameter '${paramName}' must be an integer, got '${displayValue}'`,
        );
        continue;
      }

      // Range validation
      if (rule.min !== undefined && numValue < rule.min) {
        errors.push(
          `Parameter '${paramName}' must be at least ${rule.min}, got ${rule.sensitive ? REDACTED : numValue}`,
        );
      }

      if (rule.max !== undefined && numValue > rule.max) {
        errors.push(
          `Parameter '${paramName}' must be at most ${rule.max}, got ${rule.sensitive ? REDACTED : numValue}`,
        );
      }

      if (rule.allowedValues && !rule.allowedValues.includes(String(numValue))) {
        errors.push(
          `Parameter '${paramName}' must be one of: ${rule.allowedValues.join(", ")}, got '${displayValue}'`,
        );
      }
    } else if (rule.type === "string") {
      if (typeof value !== "string") {
        errors.push(
          `Parameter '${paramName}' must be a string, got ${typeof value}`,
        );
        continue;
      }

      // Allowed values validation
      if (rule.allowedValues && !rule.allowedValues.includes(value)) {
        errors.push(
          `Parameter '${paramName}' must be one of: ${rule.allowedValues.join(", ")}, got '${displayValue}'`,
        );
      }
    } else if (rule.type === "boolean") {
      if (typeof value !== "boolean") {
        errors.push(
          `Parameter '${paramName}' must be a boolean, got ${typeof value}`,
        );
      }
    } else if (rule.type === "object") {
      const isArray = Array.isArray(value);
      if (typeof value !== "object" || value === null || isArray !== !!rule.isArray) {
        errors.push(
          `Parameter '${paramName}' must be ${rule.isArray ? "an array" : "an object"}, got ${isArray ? "array" : typeof value}`,
        );
      }
    }
  }

  if (errors.length > 0) {
    throw new Error(errors.join("; "));
  }
  return valid;
}

const MIN_POLL_SECONDS = 2;
const DEFAULT_POLL_SECONDS = 10;
// Above 2^31-1 ms setTimeout fires after 1 ms, which would hammer the gateway.
const MAX_POLL_SECONDS = 24 * 60 * 60;

/** A poll interval in seconds as milliseconds: 10 s when unset or invalid, 2 s to 24 h, and 0 for none. */
export function pollInterval(value: unknown): number {
  if (value === "" || value === undefined || value === null) {
    return DEFAULT_POLL_SECONDS * 1000;
  }
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return DEFAULT_POLL_SECONDS * 1000;
  }
  if (seconds === 0) return 0;
  return Math.min(Math.max(seconds, MIN_POLL_SECONDS), MAX_POLL_SECONDS) * 1000;
}
