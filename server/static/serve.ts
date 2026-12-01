import { createReadStream, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import type { ServerResponse } from "node:http";
import { sendError, STATUS } from "../http.ts";

/**
 * Static file serving (issue 02): serves the built frontend from
 * dist/ with path-traversal protection and content types.
 */

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const DEFAULT_CONTENT_TYPE = "application/octet-stream";

/** Resolve a request path to a safe file inside the static root. */
export function resolveStaticPath(args: {
  staticRoot: string;
  requestPath: string;
}): string | null {
  const decoded = decodeURIComponent(args.requestPath);
  const normalized = normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(args.staticRoot, normalized);
  if (!filePath.startsWith(args.staticRoot)) return null;
  return filePath;
}

/** Serve a static file, or send the typed error payload. */
export function serveStaticFile(
  response: ServerResponse,
  args: { staticRoot: string; requestPath: string },
): void {
  const filePath = resolveStaticPath(args);
  if (filePath === null) {
    sendError(response, {
      status: STATUS.BAD_REQUEST,
      kind: "invalid-path",
      message: "requested path escapes the static root",
    });
    return;
  }
  let stats;
  try {
    stats = statSync(filePath);
  } catch {
    sendError(response, {
      status: STATUS.NOT_FOUND,
      kind: "not-found",
      message: "static file not found",
    });
    return;
  }
  if (!stats.isFile()) {
    sendError(response, {
      status: STATUS.NOT_FOUND,
      kind: "not-found",
      message: "static path is not a file",
    });
    return;
  }
  const contentType = CONTENT_TYPES[extname(filePath)] ?? DEFAULT_CONTENT_TYPE;
  response.writeHead(STATUS.OK, {
    "content-type": contentType,
    "content-length": stats.size,
  });
  createReadStream(filePath).pipe(response);
}
