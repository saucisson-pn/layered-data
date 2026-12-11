// The layer API domain model (issue 23): the pure name rule of the
// read-only layer endpoints. A layer name on the wire is one candidate
// segment of /api/layers/:name - this module judges only whether the
// .ld grammar can write such a name at all; whether the served corpus
// contains it is the catalog's question, answered with a 404.

/** A wire layer name judged against the .ld grammar: a distinct domain primitive. */
export type LayerName = string & { readonly __brand: "LayerName" };

const LAYER_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/**
 * Type guard narrowing a wire value to a layer name: the .ld grammar
 * writes a layer name as ONE identifier token (tokenizer: start
 * [A-Za-z_], body [A-Za-z0-9_.-]). Everything else - a space, a slash,
 * a percent sign, a leading digit - cannot name a layer, whatever the
 * corpus contains, and the endpoints answer a truthful 400.
 */
export function isLayerName(value: unknown): value is LayerName {
  return typeof value === "string" && LAYER_NAME_PATTERN.test(value);
}

/** Thrown when a wire value is not a layer name the grammar can write. */
export class InvalidLayerNameError extends Error {
  readonly violation: string;

  /** @param fields named fields: the rejected value as the violated rule */
  constructor(fields: { readonly value: string }) {
    super(`not a layer name: ${fields.value}`);
    this.name = "InvalidLayerNameError";
    this.violation = fields.value;
  }
}

/** Parses a wire value into a layer name; a typed domain error when the guard refuses it. */
export function layerName(value: string): LayerName {
  if (!isLayerName(value)) {
    throw new InvalidLayerNameError({ value });
  }
  return value;
}
