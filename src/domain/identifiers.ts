// Nominal identifiers of the domain.
//
// A bare string can never pose as a layer name or a path segment: the
// brand is only acquired where external input is parsed (the language
// parser and the compiler - the parse boundary of the whole space),
// never by accident. Everything downstream - the space kernel, the
// checks, the views - trusts these types and never re-validates them
// (rebuild plan item 13; original ADR-0113).

/** The bare name of a layer, as the language writes it. */
export type LayerName = string & { readonly brand: "LayerName" };

/** One segment of a path within a layer. */
export type PathSegment = string & { readonly brand: "PathSegment" };

/** A path within a layer: an ordered list of path segments. */
export type LayerPath = PathSegment[];

// ---- boundary constructors ------------------------------------------------
// These functions are the only door through which a plain string
// becomes a domain identifier. They are called by the language parser
// and the compiler; nowhere else.

/** Brand a layer name at the parse boundary. */
export function asLayerName(value: string): LayerName {
  return value as LayerName;
}

/** Brand a path segment at the parse boundary. */
export function asPathSegment(value: string): PathSegment {
  return value as PathSegment;
}

/** Brand a whole path coming from an external boundary. */
export function asLayerPath(segments: readonly string[]): LayerPath {
  return segments.map(asPathSegment);
}

/** The identifier of one placed canvas element (e1, e2, ...). */
export type CanvasElementId = string & { readonly brand: "CanvasElementId" };

/** The identifier of one canvas arc (a1, a2, ...). */
export type CanvasArcId = string & { readonly brand: "CanvasArcId" };

/** Brand a canvas element id at the parse boundary. */
export function asCanvasElementId(value: string): CanvasElementId {
  return value as CanvasElementId;
}

/** Brand a canvas arc id at the parse boundary. */
export function asCanvasArcId(value: string): CanvasArcId {
  return value as CanvasArcId;
}

/** Escape one identifier for use inside a joined composite key: the
 * encoding never contains the separator characters the flat keys of
 * the kernel use (| / \u0001 \u0002), so a quoted key cannot alias
 * another address - the flat-key twin of the trie interning of the
 * original kernel. */
export function encodeKeySegment(segment: string): string {
  return encodeURIComponent(segment);
}

/** The separator of the flat composite keys: the control character
 * \u0001, which the segment encoding never emits (encodeURIComponent
 * escapes it), so joined keys cannot alias. */
const FLAT_KEY_SEPARATOR = "\u0001";

/** The collision-free flat key of an address: separator-escaped
 * segments joined by \\u0001. The space kernel appends \\u0002 for its
 * dependency keys; the checks and the validation use it as the
 * deduplication key of an address. */
export function flatAddressKey({ layer, path }: { layer: LayerName; path: readonly PathSegment[] }): string {
  return encodeKeySegment(layer) + FLAT_KEY_SEPARATOR + path.map(encodeKeySegment).join(FLAT_KEY_SEPARATOR);
}