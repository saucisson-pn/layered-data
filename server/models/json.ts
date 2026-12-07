// JSON value model shared by the store contract and the HTTP payloads.

/** A JSON-compatible value. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { readonly [key: string]: JsonValue };

/** Type guard narrowing an unknown payload to JsonValue. */
export function isJsonValue(payload: unknown): payload is JsonValue {
  if (payload === null) return true;
  if (typeof payload === "string" || typeof payload === "boolean") return true;
  if (typeof payload === "number") return Number.isFinite(payload);
  if (Array.isArray(payload)) return payload.every(isJsonValue);
  if (typeof payload === "object") {
    // Justification: typeof narrows to object; the cast only restates
    // the index-signature shape for Object.values.
    return Object.values(payload as Record<string, unknown>).every(isJsonValue);
  }
  return false;
}
