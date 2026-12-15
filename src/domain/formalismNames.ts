// Formalism names (rebuild item 30, original issue #143 and ADR-0115):
// the pure name rules of the owned, named entities. One formalism is
// one versioned layer; a built-in formalism is a kernel layer named by
// a bare identifier (the corpus alphabet), a user formalism is named
// `@owner/name` - the owner segment is the account's namespace, the
// name segment is one identifier token. The two name spaces are
// disjoint by construction, so a user formalism can never shadow a
// built-in: the bare-name space is the kernel's alone and the staging
// protocol refuses any bare claim from the quarry (ADR-0106). This
// module is pure pattern knowledge - it judges names, it stores
// nothing; the parse boundary brands the strings it accepts
// (identifiers.ts), the server reuses these rules at its own
// boundaries (the write door, the record contracts).

/** The marker that opens an owner namespace in a formalism name. */
export const NAMESPACE_MARKER = "@";

/** The separator between the owner segment and the name segment. */
export const FORMALISM_NAMESPACE_SEPARATOR = "/";

/** One identifier segment as the .ld grammar writes it (tokenizer: start [A-Za-z_], body [A-Za-z0-9_.-]). */
const SEGMENT_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

/** The full shape of a user formalism name: `@owner/name`, both segments identifiers. */
const USER_FORMALISM_NAME_PATTERN = /^@[A-Za-z_][A-Za-z0-9_.-]*\/[A-Za-z_][A-Za-z0-9_.-]*$/;

/** A formalism name as the domain brands it at the parse boundary. */
export type FormalismName = string & { readonly __brand: "FormalismName" };

/** The two segments of a user formalism name. */
export interface FormalismNameSegments {
  readonly owner: string;
  readonly layer: string;
}

/**
 * Tests whether a name is a bare formalism name - the kernel's own
 * alphabet, one identifier token. The built-in corpus lives here and
 * nowhere else; a claim on a bare name from the user space is
 * refused, never shadowed.
 */
export function isBareFormalismName(name: string): boolean {
  return SEGMENT_PATTERN.test(name);
}

/**
 * Type guard narrowing a wire value to a user formalism name:
 * `@owner/name`, both segments written as the grammar writes them.
 */
export function isUserFormalismName(value: unknown): value is FormalismName {
  return typeof value === "string" && USER_FORMALISM_NAME_PATTERN.test(value);
}

/**
 * Type guard narrowing a wire value to any formalism name: a bare
 * kernel token or a user `@owner/name` - the two name spaces together.
 */
export function isFormalismName(value: unknown): value is FormalismName {
  return typeof value === "string" && (isBareFormalismName(value) || isUserFormalismName(value));
}

/**
 * Splits a user formalism name into its owner and name segments.
 * Null when the name is not a user formalism name - the caller judges
 * what that refusal means at its own boundary.
 */
export function splitUserFormalismName(name: string): FormalismNameSegments | null {
  if (!isUserFormalismName(name)) {
    return null;
  }
  const separatorAt = name.indexOf(FORMALISM_NAMESPACE_SEPARATOR);
  // Justification: the pattern guarantees exactly one separator with
  // non-empty segments on both sides.
  return {
    owner: name.slice(NAMESPACE_MARKER.length, separatorAt),
    layer: name.slice(separatorAt + FORMALISM_NAMESPACE_SEPARATOR.length),
  };
}

/**
 * Composes a user formalism name from its segments. The caller
 * guarantees the segments are grammar-writable; the composition is
 * the one place the `@owner/name` shape is written.
 */
export function userFormalismName({ owner, layer }: FormalismNameSegments): FormalismName {
  return (NAMESPACE_MARKER + owner + FORMALISM_NAMESPACE_SEPARATOR + layer) as FormalismName;
}

/** Brands a formalism name at the parse boundary: the caller has already validated the shape. */
export function asFormalismName(value: string): FormalismName {
  return value as FormalismName;
}
