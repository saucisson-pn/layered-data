import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "../models/errors.ts";
import { isJsonValue } from "../models/json.ts";
import type { JsonValue } from "../models/json.ts";

/** Maximum accepted request body size. */
export const MAX_BODY_BYTES = 1024 * 1024;

// Truthful status codes, as named constants.
export const HTTP_STATUS_OK = 200;
export const HTTP_STATUS_CREATED = 201;
export const HTTP_STATUS_BAD_REQUEST = 400;
export const HTTP_STATUS_FORBIDDEN = 403;
export const HTTP_STATUS_NOT_FOUND = 404;
export const HTTP_STATUS_METHOD_NOT_ALLOWED = 405;
export const HTTP_STATUS_CONFLICT = 409;
export const HTTP_STATUS_PAYLOAD_TOO_LARGE = 413;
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

/** Sends the typed error payload of an HttpError. */
export function sendError(options: { readonly response: ServerResponse; readonly error: HttpError }): void {
  const { response, error } = options;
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
