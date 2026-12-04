import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "../models/errors.ts";
import { matchRoute } from "../services/router.ts";
import type { RouteContext, RouteHandler, RouteKey } from "../services/router.ts";
import { requestPathname, sendError } from "./httpUtils.ts";
import { serveStatic } from "./staticFiles.ts";

export interface AppServerOptions {
  readonly routes: ReadonlyMap<RouteKey, RouteHandler>;
  readonly context: RouteContext;
  readonly staticRoot: string;
}

// The node:http adapter: translates HTTP requests into route handler
// calls, with truthful status codes (404/405/500) and the typed error
// payload on every failure.
export function createAppServer(options: AppServerOptions) {
  return createServer((request: IncomingMessage, response: ServerResponse) => {
    void handleRequest(request, response, options).catch((error: unknown) => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof HttpError) {
        sendError(response, error);
        return;
      }
      sendError(response, new HttpError(500, "internal", "internal server error", { cause: error }));
    });
  });
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  options: AppServerOptions,
): Promise<void> {
  const pathname = requestPathname(request);
  const match = matchRoute(options.routes, request.method ?? "GET", pathname);
  if (match.kind === "handler") {
    await match.handler(request, response, options.context);
    return;
  }
  if (match.kind === "method-not-allowed") {
    response.setHeader("allow", match.allowedMethods.join(", "));
    sendError(response, new HttpError(405, "method-not-allowed", "method not allowed on this resource"));
    return;
  }
  if (pathname.startsWith("/api/")) {
    sendError(response, new HttpError(404, "not-found", "unknown API route"));
    return;
  }
  await serveStatic(request, response, options.staticRoot);
}
