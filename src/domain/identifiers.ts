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
