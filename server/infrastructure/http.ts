import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "../models/errors.ts";
import { isJsonValue } from "../models/json.ts";
import type { JsonValue } from "../models/json.ts";

/** Maximum accepted request body size. */
export const MAX_BODY_BYTES = 1024 * 1024;

// Security response headers (issue 24), defined exactly once here and
// applied to every response of the app server - JSON, static files and
// errors alike. HSTS deliberately does not belong to this list: TLS
// terminates at the reverse proxy (docs/deployment.md), and a header
// must not be duplicated by app and proxy.

/** The security headers applied to every response, as name/value pairs. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' https://api.github.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
};

/** Applies the security headers to one response before it is written. */
export function applySecurityHeaders(response: ServerResponse): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    response.setHeader(name, value);
  }
}

// Truthful status codes, as named constants.
export const HTTP_STATUS_OK = 200;

/** The Allow header of a static document path: HEAD is served as GET (issue 24). */
export const ALLOW_GET_HEAD = "GET, HEAD";
export const HTTP_STATUS_FOUND = 302;
export const HTTP_STATUS_CREATED = 201;
export const HTTP_STATUS_UNAUTHORIZED = 401;
export const HTTP_STATUS_BAD_REQUEST = 400;
export const HTTP_STATUS_FORBIDDEN = 403;
export const HTTP_STATUS_NOT_FOUND = 404;
export const HTTP_STATUS_METHOD_NOT_ALLOWED = 405;
export const HTTP_STATUS_CONFLICT = 409;
export const HTTP_STATUS_PAYLOAD_TOO_LARGE = 413;
export const HTTP_STATUS_UNPROCESSABLE = 422;
export const HTTP_STATUS_TOO_MANY_REQUESTS = 429;
export const HTTP_STATUS_INTERNAL = 500;

/**
 * Raw request path without the query string, percent-decoded. Parsed
 * from request.url directly instead of the URL class, because URL
 * normalizes dot segments (including their percent-encoded forms)
 * before a traversal guard could see them. A malformed percent
 * encoding is a truthful client error (400), not a 500.
 */
export function requestPathname(request: IncomingMessage): string {
  const raw = request.url ?? "/";
  const withoutQuery = raw.split("?")[0] ?? "/";
  try {
    return decodeURIComponent(withoutQuery);
  } catch (error) {
    throw new HttpError({
      status: HTTP_STATUS_BAD_REQUEST,
      code: "malformed-path",
      message: "request path is not valid percent-encoding",
      cause: error,
    });
  }
}

/** Default page size of list endpoints when the client passes no limit. */
export const DEFAULT_LIST_LIMIT = 50;
/** Maximum page size of list endpoints (unbounded responses are a finding). */
export const MAX_LIST_LIMIT = 200;

/** The parsed limit/offset pagination of one list request. */
export interface ListPagination {
  readonly limit: number;
  readonly offset: number;
}

/** Fields of parseListPagination. */
export interface ParseListPaginationOptions {
  readonly request: IncomingMessage;
}

/**
 * Parses the ?limit=&offset= pagination of a list request. Both default
 * sensibly (50 / 0); limit is capped at MAX_LIST_LIMIT. A malformed or
 * out-of-range value is a truthful 400 invalid-pagination, not a 500.
 */
export function parseListPagination(options: ParseListPaginationOptions): ListPagination {
  const { request } = options;
  const query = (request.url ?? "/").split("?")[1] ?? "";
  const parameters = new URLSearchParams(query);
  const parsePageValue = (raw: string | null, name: string): number | undefined => {
    if (raw === null) {
      return undefined;
    }
    if (!/^\d+$/.test(raw)) {
      throw new HttpError({
        status: HTTP_STATUS_BAD_REQUEST,
        code: "invalid-pagination",
        message: `${name} must be a non-negative integer`,
      });
    }
    return Number.parseInt(raw, 10);
  };
  const rawLimit = parsePageValue(parameters.get("limit"), "limit");
  const rawOffset = parsePageValue(parameters.get("offset"), "offset");
  const limit = rawLimit ?? DEFAULT_LIST_LIMIT;
  if (limit <= 0 || limit > MAX_LIST_LIMIT) {
    throw new HttpError({
      status: HTTP_STATUS_BAD_REQUEST,
      code: "invalid-pagination",
      message: `limit must be between 1 and ${MAX_LIST_LIMIT}`,
    });
  }
  return { limit, offset: rawOffset ?? 0 };
}

/** Fields of a JSON response. */
export interface JsonResponse {
  readonly response: ServerResponse;
  readonly status: number;
  readonly payload: JsonValue;
}

/** Sends a JSON response with the given status. */
export function sendJson(options: JsonResponse): void {
  const { response, status, payload } = options;
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

// Typed error payload, same shape on every endpoint:
// {"error": {"code": string, "message": string}}.

/** Sends the typed error payload of an HttpError, with its headers (issue 25's Retry-After). */
export function sendError(options: { readonly response: ServerResponse; readonly error: HttpError }): void {
  const { response, error } = options;
  if (error.headers !== undefined) {
    for (const [name, value] of Object.entries(error.headers)) {
      response.setHeader(name, value);
    }
  }
  sendJson({
    response,
    status: error.status,
    payload: { error: { code: error.code, message: error.message } },
  });
}

/** Fields of a JSON body read. */
export interface ReadJsonBodyOptions {
  readonly request: IncomingMessage;
  readonly limitBytes: number;
}

/**
 * Reads and parses a JSON request body up to limitBytes. Empty bodies,
 * invalid JSON and non-JSON values are truthful 400s; oversized bodies
 * are a 413.
 */
export async function readJsonBody(options: ReadJsonBodyOptions): Promise<JsonValue> {
  const { request, limitBytes } = options;
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    // Justification: IncomingMessage is a stream of Buffers; the cast
    // only restates the stream's element type.
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total > limitBytes) {
      throw new HttpError({
        status: HTTP_STATUS_PAYLOAD_TOO_LARGE,
        code: "payload-too-large",
        message: `body exceeds ${limitBytes} bytes`,
      });
    }
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text === "") {
    throw new HttpError({
      status: HTTP_STATUS_BAD_REQUEST,
      code: "empty-body",
      message: "request body is empty",
    });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    throw new HttpError({
      status: HTTP_STATUS_BAD_REQUEST,
      code: "invalid-json",
      message: "request body is not valid JSON",
      cause: error,
    });
  }
  if (!isJsonValue(payload)) {
    throw new HttpError({
      status: HTTP_STATUS_BAD_REQUEST,
      code: "invalid-json",
      message: "request body is not a JSON value",
    });
  }
  return payload;
}
