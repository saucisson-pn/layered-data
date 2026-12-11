import type { IncomingMessage, ServerResponse } from "node:http";
import type { StateStore } from "../services/ports.ts";
import type { RequestAuth } from "./auth/credentials.ts";

/** HTTP methods the router distinguishes. */
export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE" | "HEAD";

/** Route table key: "<METHOD> <pathname>". */
export type RouteKey = `${HttpMethod} ${string}`;

/** Per-request context handed to route handlers. */
export interface RouteContext {
  readonly store: StateStore;
}

/** Fields of one route handler call. */
export interface RouteCall {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly context: RouteContext;
  /** The authenticated identity, set for credential-checked routes (issue 19). */
  readonly auth?: RequestAuth;
}

/** A route handler. */
export type RouteHandler = (call: RouteCall) => void | Promise<void>;

/** The routing decision. */
export type RouteMatch =
  | { readonly kind: "handler"; readonly handler: RouteHandler }
  | { readonly kind: "not-found" }
  | { readonly kind: "method-not-allowed"; readonly allowedMethods: HttpMethod[] };

/** Fields of a routing decision. */
export interface MatchRouteOptions {
  readonly routes: ReadonlyMap<RouteKey, RouteHandler>;
  readonly method: string;
  readonly pathname: string;
}

// Pure routing decision: exact "METHOD path" match first, then the
// parametric keys ("METHOD path/:param", issue 23) segment by segment
// in registration order, then 405 with the allowed methods when the
// path exists under another verb (exact or parametric), else 404.
// Truthful status codes are the adapter's job.

/**
 * Matches a parametric pattern ("/api/layers/:name") against a
 * pathname, segment by segment. A parameter segment (":name") matches
 * any non-empty segment; every other segment must match exactly.
 */
function parametricMatch(options: { readonly pattern: string; readonly pathname: string }): boolean {
  const { pattern, pathname } = options;
  const patternSegments = pattern.split("/");
  const pathSegments = pathname.split("/");
  if (patternSegments.length !== pathSegments.length) {
    return false;
  }
  for (let index = 0; index < patternSegments.length; index++) {
    const patternSegment = patternSegments[index] ?? "";
    const pathSegment = pathSegments[index] ?? "";
    if (patternSegment.startsWith(":")) {
      if (pathSegment === "") {
        return false;
      }
      continue;
    }
    if (patternSegment !== pathSegment) {
      return false;
    }
  }
  return true;
}

/**
 * Matches a request against the route table. The method is an untrusted
 * string; the casts below restate the RouteKey/HttpMethod invariants
 * that the route table itself maintains.
 */
export function matchRoute(options: MatchRouteOptions): RouteMatch {
  const { routes, method, pathname } = options;
  // Justification: RouteKey is the template type `${HttpMethod} ${string}`;
  // any lookup string is a candidate key, valid or not.
  const routeKey = `${method} ${pathname}` as RouteKey;
  const handler = routes.get(routeKey);
  if (handler !== undefined) {
    return { kind: "handler", handler };
  }
  for (const [key, keyHandler] of routes) {
    const separator = key.indexOf(" ");
    const keyMethod = key.slice(0, separator);
    const keyPath = key.slice(separator + 1);
    if (keyMethod !== method || !keyPath.includes("/:")) {
      continue;
    }
    if (parametricMatch({ pattern: keyPath, pathname })) {
      return { kind: "handler", handler: keyHandler };
    }
  }
  const allowedMethods = [...routes.keys()]
    .filter((key) => {
      const separator = key.indexOf(" ");
      const keyPath = key.slice(separator + 1);
      return keyPath.includes("/:") ? parametricMatch({ pattern: keyPath, pathname }) : keyPath === pathname;
    })
    // Justification: every key was built from an HttpMethod member.
    .map((key) => key.slice(0, key.indexOf(" ")) as HttpMethod)
    // Two parametric patterns of one method can match the same pathname:
    // the Allow header states each allowed method once.
    .filter((method, index, all) => all.indexOf(method) === index)
    .sort();
  // HEAD is answered as the GET it describes (issue 24), so a path that
  // allows GET truthfully allows HEAD too.
  if (allowedMethods.includes("GET") && !allowedMethods.includes("HEAD")) {
    allowedMethods.push("HEAD");
    allowedMethods.sort();
  }
  if (allowedMethods.length > 0) {
    return { kind: "method-not-allowed", allowedMethods };
  }
  return { kind: "not-found" };
}
