// Domain model of the client-side route (issue 09): the shell routes
// are a closed set matched purely from the pathname. No router library:
// the shell has two routes and the matcher is exhaustive on them.

/** The routes of the app shell. */
export type Route = { readonly kind: "landing" } | { readonly kind: "not-found" };

/**
 * Matches a pathname to its route: the root is the landing shell,
 * every other path is the NotFound page.
 */
export function matchRoute(pathname: string): Route {
  return pathname === "/" ? { kind: "landing" } : { kind: "not-found" };
}
