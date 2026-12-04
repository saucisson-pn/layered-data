export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { readonly [key: string]: JsonValue };

export function isJsonValue(payload: unknown): payload is JsonValue {
  if (payload === null) return true;
  if (typeof payload === "string" || typeof payload === "boolean") return true;
  if (typeof payload === "number") return Number.isFinite(payload);
  if (Array.isArray(payload)) return payload.every(isJsonValue);
  if (typeof payload === "object") {
    return Object.values(payload as Record<string, unknown>).every(isJsonValue);
  }
  return false;
}
