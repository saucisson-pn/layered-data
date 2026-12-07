// Domain model of the client-side route (issue 09): the shell routes
// are a closed set matched purely from the pathname. No router library:
// the shell has three routes and the matcher is exhaustive on them.

/** The routes of the app shell. */
export type Route = { readonly kind: "landing" } | { readonly kind: "review" } | { readonly kind: "not-found" };

/** A URL pathname, produced by the pathname validator only. */
export type Pathname = string & { readonly __pathname: "Pathname" };

/** Brands a string starting with "/" as a Pathname. */
export function pathname(value: string): Pathname {
  if (!value.startsWith("/")) {
    throw new Error(`pathname must start with "/": ${value}`);
  }
  return value as Pathname;
}

/**
 * Matches a pathname to its route: the root is the landing shell,
 * /review is the authenticated review panel (issue 21), every other
 * path is the NotFound page.
 */
export function matchRoute(path: Pathname): Route {
  if (path === "/") {
    return { kind: "landing" };
  }
  if (path === "/review") {
    return { kind: "review" };
  }
  return { kind: "not-found" };
}
