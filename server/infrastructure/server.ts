import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "../models/errors.ts";
import { matchRoute } from "./router.ts";
import type { RouteContext, RouteHandler, RouteKey } from "./router.ts";
import {
  HTTP_STATUS_INTERNAL,
  HTTP_STATUS_METHOD_NOT_ALLOWED,
  HTTP_STATUS_NOT_FOUND,
  requestPathname,
  sendError,
} from "./http.ts";
import { logEvent } from "./logger.ts";
import { serveStatic } from "./staticFiles.ts";

/** Fields of the app server factory. */
export interface AppServerOptions {
  readonly routes: ReadonlyMap<RouteKey, RouteHandler>;
  readonly context: RouteContext;
  readonly staticRoot: string;
}

// The node:http adapter: translates HTTP requests into route handler
// calls, with truthful status codes (400/404/405/500) and the typed
// error payload on every failure. Each section narrates a structured
// DEBUG event pinned by the HTTP harness. Static files are GET-only.

/** Creates the node:http server of the application. */
export function createAppServer(options: AppServerOptions) {
  return createServer((request: IncomingMessage, response: ServerResponse) => {
    void handleRequest(request, response, options).catch((error: unknown) => {
      logEvent({ level: "ERROR", event: "http.request.failed", fields: { error: String(error) } });
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof HttpError) {
        sendError({ response, error });
        return;
      }
      sendError({
        response,
        error: new HttpError({
          status: HTTP_STATUS_INTERNAL,
          code: "internal",
          message: "internal server error",
          cause: error,
        }),
      });
    });
  });
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: AppServerOptions,
): Promise<void> {
  const pathname = requestPathname(request);
  const method = request.method ?? "GET";
  logEvent({ level: "DEBUG", event: "http.request", fields: { method, pathname } });
  const match = matchRoute({ routes: options.routes, method, pathname });
  if (match.kind === "handler") {
    await match.handler(request, response, options.context);
    return;
  }
  if (match.kind === "method-not-allowed") {
    response.setHeader("allow", match.allowedMethods.join(", "));
    sendError({
      response,
      error: new HttpError({
        status: HTTP_STATUS_METHOD_NOT_ALLOWED,
        code: "method-not-allowed",
        message: "method not allowed on this resource",
      }),
    });
    return;
  }
  if (pathname.startsWith("/api/")) {
    sendError({
      response,
      error: new HttpError({
        status: HTTP_STATUS_NOT_FOUND,
        code: "not-found",
        message: "unknown API route",
      }),
    });
    return;
  }
  if (method !== "GET") {
    response.setHeader("allow", "GET");
    sendError({
      response,
      error: new HttpError({
        status: HTTP_STATUS_METHOD_NOT_ALLOWED,
        code: "method-not-allowed",
        message: "static resources are GET-only",
      }),
    });
    return;
  }
  await serveStatic({ request, response, staticRoot: options.staticRoot });
}
