/**
 * The JSON value type every persisted or wire payload conforms to.
 * Non-finite numbers are rejected: they do not survive JSON.stringify.
 */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

/** Type guard narrowing unknown input to JsonValue at the boundary. */
export function isJsonValue(value: unknown): value is JsonValue {
  if (value === null) return true;
  const valueType = typeof value;
  if (valueType === "boolean" || valueType === "string") return true;
  if (valueType === "number") return Number.isFinite(value);
  if (valueType !== "object") return false;
  if (Array.isArray(value)) return value.every(isJsonValue);
  // Only plain objects are JSON objects: class instances (Date, Map,
  // ...) are rejected even when they hold no own enumerable values.
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  // Plain object per the prototype check above, so indexing is safe.
  const record = value as Record<string, unknown>;
  return Object.values(record).every(isJsonValue);
}
