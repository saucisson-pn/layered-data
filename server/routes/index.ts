import type { IncomingMessage, ServerResponse } from "node:http";
import type { StateStore, StoreRecord } from "../../src/application/store.ts";
import { isOk } from "../../src/domain/result.ts";
import { parseStoreKey, parseStoreNamespace } from "../../src/application/store.ts";
import type { JsonValue } from "../../src/domain/json.ts";
import { readJsonBody, sendError, sendJson, STATUS } from "../http.ts";

/**
 * Route table (issue 02): the scaffold exposes a health endpoint and a
 * minimal state-store resource so the one store contract is exercised
 * end to end from the first commit.
 */

export type RouteContext = {
  store: StateStore;
};

export type RouteArgs = {
  request: IncomingMessage;
  response: ServerResponse;
  context: RouteContext;
  params: Record<string, string>;
};

type RouteHandler = (args: RouteArgs) => void | Promise<void>;

type Route = {
  method: string;
  pathPattern: string;
  regex: RegExp;
  handler: RouteHandler;
};

/** Serialize a StoreRecord to its wire (JSON) shape. */
function recordToJson(record: StoreRecord): JsonValue {
  return {
    namespace: record.namespace,
    key: record.key,
    value: record.value,
    revision: record.revision,
  };
}

function compilePattern(pathPattern: string): RegExp {
  const regex = pathPattern.replace(/:[^/]+/g, "([^/]+)");
  return new RegExp(`^${regex}$`);
}

function extractParams(pathPattern: string, match: RegExpMatchArray): Record<string, string> {
  const names = [...pathPattern.matchAll(/:([^/]+)/g)].map((entry) => entry[1] ?? "");
  const params: Record<string, string> = {};
  names.forEach((name, index) => {
    params[name] = match[index + 1] ?? "";
  });
  return params;
}

function healthHandler(args: RouteArgs): void {
  sendJson(args.response, { status: STATUS.OK, body: { status: "ok" } });
}

function storeReadHandler(args: RouteArgs): void {
  const namespace = parseStoreNamespace(args.params["namespace"] ?? "");
  const key = parseStoreKey(args.params["key"] ?? "");
  if (!isOk(namespace) || !isOk(key)) {
    sendError(args.response, {
      status: STATUS.BAD_REQUEST,
      kind: "invalid-parameter",
      message: "namespace or key failed validation",
    });
    return;
  }
  const result = args.context.store.read({ namespace: namespace.value, key: key.value });
  if (!isOk(result)) {
    sendError(args.response, {
      status: STATUS.BAD_REQUEST,
      kind: result.error.kind,
      message: "store read failed",
      details: { value: result.error.value },
    });
    return;
  }
  if (result.value === null) {
    sendError(args.response, {
      status: STATUS.NOT_FOUND,
      kind: "not-found",
      message: "no record for the given namespace and key",
    });
    return;
  }
  sendJson(args.response, { status: STATUS.OK, body: recordToJson(result.value) });
}

async function storeWriteHandler(args: RouteArgs): Promise<void> {
  const namespace = parseStoreNamespace(args.params["namespace"] ?? "");
  const key = parseStoreKey(args.params["key"] ?? "");
  if (!isOk(namespace) || !isOk(key)) {
    sendError(args.response, {
      status: STATUS.BAD_REQUEST,
      kind: "invalid-parameter",
      message: "namespace or key failed validation",
    });
    return;
  }
  const body = await readJsonBody(args.request);
  if (body === null) {
    sendError(args.response, {
      status: STATUS.BAD_REQUEST,
      kind: "invalid-body",
      message: "request body must be a JSON value",
    });
    return;
  }
  const result = args.context.store.write({
    namespace: namespace.value,
    key: key.value,
    value: body,
  });
  if (!isOk(result)) {
    sendError(args.response, {
      status: STATUS.BAD_REQUEST,
      kind: result.error.kind,
      message: "store write failed",
      details: { value: result.error.value },
    });
    return;
  }
  sendJson(args.response, { status: STATUS.CREATED, body: recordToJson(result.value) });
}

function route(args: {
  method: string;
  pathPattern: string;
  handler: RouteHandler;
}): Route {
  return {
    method: args.method,
    pathPattern: args.pathPattern,
    regex: compilePattern(args.pathPattern),
    handler: args.handler,
  };
}

/** The scaffold's route table. */
export function buildRoutes(): Route[] {
  return [
    route({ method: "GET", pathPattern: "/health", handler: healthHandler }),
    route({ method: "GET", pathPattern: "/store/:namespace/:key", handler: storeReadHandler }),
    route({ method: "PUT", pathPattern: "/store/:namespace/:key", handler: storeWriteHandler }),
  ];
}

/** Dispatch an incoming request to the first matching route; returns false when none matches. */
export async function dispatch(
  request: IncomingMessage,
  response: ServerResponse,
  context: RouteContext,
): Promise<boolean> {
  const url = new URL(request.url ?? "/", "http://localhost");
  const path = url.pathname;
  for (const routeEntry of buildRoutes()) {
    if (routeEntry.method !== request.method) continue;
    const match = routeEntry.regex.exec(path);
    if (match === null) continue;
    const params = extractParams(routeEntry.pathPattern, match);
    await routeEntry.handler({ request, response, context, params });
    return true;
  }
  return false;
}
