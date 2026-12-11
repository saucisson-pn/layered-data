import { createReadStream } from "node:fs";
import type { Stats } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { HttpError } from "../models/errors.ts";
import { HTTP_STATUS_FORBIDDEN, HTTP_STATUS_NOT_FOUND, HTTP_STATUS_OK, requestPathname } from "./http.ts";

// Complete MIME table (issue 24): every extension the build output and
// the public files can carry, each with its charset where text
// warrants one; unknown extensions fall back to the octet stream.
const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".wasm": "application/wasm",
};

/** Cache policy of the Vite-fingerprinted assets: hashed, so immutable. */
const ASSETS_CACHE_CONTROL = "public, max-age=31536000, immutable";
/** Cache policy of everything else (HTML, robots, sitemap): revalidate always. */
const DOCUMENT_CACHE_CONTROL = "no-cache";

/** Fields of a static-file serve. */
export interface ServeStaticOptions {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly staticRoot: string;
}

// Serves the built frontend from staticRoot. The resolved path must
// stay inside staticRoot (path traversal guard). A missing file is a
// truthful 404, except for the SPA fallback (issue 21): a document
// request (Accept: text/html) outside /api/ falls back to index.html
// so the client-side routes (/review) survive a direct load or
// refresh. The fallback is document-only: an unknown path whose last
// segment carries an extension (issue 24) is an asset request and
// answers 404, never HTML - an unknown asset must not shadow the app.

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
      await serveFile({
        request,
        response,
        filePath: resolve(root, "index.html"),
        contentType: CONTENT_TYPES[".html"] ?? "text/html; charset=utf-8",
        cacheControl: cacheControlFor(pathname),
      });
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
  await serveFile({ request, response, filePath, contentType, cacheControl: cacheControlFor(pathname) });
}

/** Whether a missing file is a document request eligible for the SPA fallback. */
function wantsSpaFallback(options: { readonly request: IncomingMessage; readonly pathname: string }): boolean {
  const { request, pathname } = options;
  if (pathname.startsWith("/api/")) {
    return false;
  }
  const lastSegment = pathname.split("/").pop() ?? "";
  if (lastSegment.includes(".")) {
    // An extension in the last segment marks an asset-like path; it
    // answers a truthful 404 even for a document Accept header.
    return false;
  }
  const accept = request.headers.accept;
  return typeof accept === "string" && accept.includes("text/html");
}

/** The cache-control of one path: hashed assets are immutable, the rest revalidates. */
function cacheControlFor(pathname: string): string {
  return pathname.startsWith("/assets/") ? ASSETS_CACHE_CONTROL : DOCUMENT_CACHE_CONTROL;
}

/** Streams one file with its content type and cache policy; a HEAD sends headers only. */
async function serveFile(options: {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly filePath: string;
  readonly contentType: string;
  readonly cacheControl: string;
}): Promise<void> {
  const { request, response, filePath, contentType, cacheControl } = options;
  const info = await stat(filePath);
  response.writeHead(HTTP_STATUS_OK, {
    "content-type": contentType,
    "content-length": info.size,
    "cache-control": cacheControl,
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  createReadStream(filePath).pipe(response);
}
