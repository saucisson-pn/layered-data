import type { IncomingMessage, ServerResponse } from "node:http";
import type { StateStore } from "../services/ports.ts";
import type { RequestAuth } from "./auth/credentials.ts";

/** HTTP methods the router distinguishes. */
export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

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

// Pure routing decision: exact "METHOD path" match first, then 405 with
// the allowed methods when the path exists under another verb, else
// 404. Truthful status codes are the adapter's job.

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
  const allowedMethods = [...routes.keys()]
    .filter((key) => key.slice(key.indexOf(" ") + 1) === pathname)
    // Justification: every key was built from an HttpMethod member.
    .map((key) => key.slice(0, key.indexOf(" ")) as HttpMethod)
    .sort();
  if (allowedMethods.length > 0) {
    return { kind: "method-not-allowed", allowedMethods };
  }
  return { kind: "not-found" };
}
