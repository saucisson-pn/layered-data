// The layer API domain model (issue 23): the pure name rule of the
// read-only layer endpoints. A layer name on the wire is one candidate
// segment of /api/layers/:name - this module judges only whether the
// .ld grammar can write such a name at all; whether the served corpus
// contains it is the catalog's question, answered with a 404.

/**
 * Tests whether a wire value can be a layer name: the .ld grammar
 * writes a layer name as ONE identifier token (tokenizer: start
 * [A-Za-z_], body [A-Za-z0-9_.-]). Everything else - a space, a slash,
 * a percent sign, a leading digit - cannot name a layer, whatever the
 * corpus contains, and the endpoints answer a truthful 400.
 */
export function isLayerNameText(value: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(value);
}
