import type { IncomingMessage, ServerResponse } from "node:http";
import { isJsonValue, type JsonValue } from "../src/domain/json.ts";

/**
 * HTTP utilities (issue 02): the wire boundary of the zero-dependency
 * Node server. Every response is JSON with a truthful status code;
 * every error payload has the same typed shape.
 */

/** The one typed error payload every endpoint returns on failure. */
export type ApiError = {
  error: {
    kind: string;
    message: string;
    details?: JsonValue;
  };
};

/** HTTP status codes used by the scaffold, as a closed set. */
export const STATUS = {
  OK: 200,
  CREATED: 201,
  NO_CONTENT: 204,
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  INTERNAL_ERROR: 500,
} as const;

export type StatusCode = (typeof STATUS)[keyof typeof STATUS];

/** Write a JSON success response. */
export function sendJson(
  response: ServerResponse,
  args: { status: StatusCode; body: JsonValue },
): void {
  const payload = JSON.stringify(args.body);
  response.writeHead(args.status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

/** Write the typed error payload. */
export function sendError(
  response: ServerResponse,
  args: { status: StatusCode; kind: string; message: string; details?: JsonValue },
): void {
  const errorBody: JsonValue = {
    error: {
      kind: args.kind,
      message: args.message,
      ...(args.details === undefined ? {} : { details: args.details }),
    },
  };
  sendJson(response, { status: args.status, body: errorBody });
}

/** Read and parse the request body as JSON; returns null on empty or invalid input. */
export async function readJsonBody(request: IncomingMessage): Promise<JsonValue | null> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (raw.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
  if (!isJsonValue(parsed)) return null;
  return parsed;
}
