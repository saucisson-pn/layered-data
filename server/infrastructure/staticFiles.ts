import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { HttpError } from "../models/errors.ts";
import { requestPathname } from "./httpUtils.ts";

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

// Serves the built frontend from staticRoot. The resolved path must
// stay inside staticRoot (path traversal guard); a missing file is a
// truthful 404, not a fallback to index.html.
export async function serveStatic(
  request: IncomingMessage,
  response: ServerResponse,
  staticRoot: string,
): Promise<void> {
  let pathname = requestPathname(request);
  if (pathname === "/") {
    pathname = "/index.html";
  }
  const root = resolve(staticRoot);
  const filePath = resolve(root, `.${pathname}`);
  if (filePath !== root && !filePath.startsWith(root + sep)) {
    throw new HttpError(403, "forbidden", "path escapes the static root");
  }
  let info;
  try {
    info = await stat(filePath);
  } catch (error) {
    throw new HttpError(404, "not-found", "file not found", { cause: error });
  }
  if (!info.isFile()) {
    throw new HttpError(404, "not-found", "not a file");
  }
  const contentType = CONTENT_TYPES[extname(filePath)] ?? "application/octet-stream";
  response.writeHead(200, { "content-type": contentType, "content-length": info.size });
  createReadStream(filePath).pipe(response);
}
