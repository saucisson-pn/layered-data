import type { IncomingMessage, ServerResponse } from "node:http";
import type { StateStore } from "./ports.ts";

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";
export type RouteKey = `${HttpMethod} ${string}`;

export interface RouteContext {
  readonly store: StateStore;
}

export type RouteHandler = (
  request: IncomingMessage,
  response: ServerResponse,
  context: RouteContext,
) => void | Promise<void>;

export type RouteMatch =
  | { readonly kind: "handler"; readonly handler: RouteHandler }
  | { readonly kind: "not-found" }
  | { readonly kind: "method-not-allowed"; readonly allowedMethods: HttpMethod[] };

// Pure routing decision: exact "METHOD path" match first, then 405 with
// the allowed methods when the path exists under another verb, else
// 404. Truthful status codes are the adapter's job.
export function matchRoute(
  routes: ReadonlyMap<RouteKey, RouteHandler>,
  method: string,
  pathname: string,
): RouteMatch {
  const handler = routes.get(`${method} ${pathname}` as RouteKey);
  if (handler !== undefined) {
    return { kind: "handler", handler };
  }
  const allowedMethods = [...routes.keys()]
    .filter((key) => key.slice(key.indexOf(" ") + 1) === pathname)
    .map((key) => key.slice(0, key.indexOf(" ")) as HttpMethod)
    .sort();
  if (allowedMethods.length > 0) {
    return { kind: "method-not-allowed", allowedMethods };
  }
  return { kind: "not-found" };
}
