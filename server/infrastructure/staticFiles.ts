import { createReadStream } from "node:fs";
import type { Stats } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { HttpError } from "../models/errors.ts";
import { HTTP_STATUS_FORBIDDEN, HTTP_STATUS_NOT_FOUND, HTTP_STATUS_OK, requestPathname } from "./http.ts";

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

/** Fields of a static-file serve. */
export interface ServeStaticOptions {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly staticRoot: string;
}

// Serves the built frontend from staticRoot. The resolved path must
// stay inside staticRoot (path traversal guard). A missing file is a
// truthful 404, except for the SPA fallback (issue 21): a document
// request (Accept: text/html) outside /api/ falls back to index.html so
// the client-side routes (/review) survive a direct load or refresh.

/**
 * Serves one static file, guarding path traversal (403) and reporting
 * missing files as a truthful 404.
 */
export async function serveStatic(options: ServeStaticOptions): Promise<void> {
  const { request, response, staticRoot } = options;
  let pathname = requestPathname(request);
  if (pathname === "/") {
    pathname = "/index.html";
  }
  const root = resolve(staticRoot);
  const filePath = resolve(root, `.${pathname}`);
  if (filePath !== root && !filePath.startsWith(root + sep)) {
    throw new HttpError({
      status: HTTP_STATUS_FORBIDDEN,
      code: "forbidden",
      message: "path escapes the static root",
    });
  }
  let info: Stats;
  try {
    info = await stat(filePath);
  } catch (error) {
    if (wantsSpaFallback({ request, pathname })) {
      await serveFile({ response, filePath: resolve(root, "index.html"), contentType: CONTENT_TYPES[".html"] ?? "text/html; charset=utf-8" });
      return;
    }
    throw new HttpError({
      status: HTTP_STATUS_NOT_FOUND,
      code: "not-found",
      message: "file not found",
      cause: error,
    });
  }
  if (!info.isFile()) {
    throw new HttpError({
      status: HTTP_STATUS_NOT_FOUND,
      code: "not-found",
      message: "not a file",
    });
  }
  const contentType = CONTENT_TYPES[extname(filePath)] ?? "application/octet-stream";
  await serveFile({ response, filePath, contentType });
}

/** Whether a missing file is a document request eligible for the SPA fallback. */
function wantsSpaFallback(options: { readonly request: IncomingMessage; readonly pathname: string }): boolean {
  const { request, pathname } = options;
  if (pathname.startsWith("/api/")) {
    return false;
  }
  const accept = request.headers.accept;
  return typeof accept === "string" && accept.includes("text/html");
}

/** Streams one file with its content type. */
async function serveFile(options: {
  readonly response: ServerResponse;
  readonly filePath: string;
  readonly contentType: string;
}): Promise<void> {
  const { response, filePath, contentType } = options;
  const info = await stat(filePath);
  response.writeHead(HTTP_STATUS_OK, { "content-type": contentType, "content-length": info.size });
  createReadStream(filePath).pipe(response);
}
