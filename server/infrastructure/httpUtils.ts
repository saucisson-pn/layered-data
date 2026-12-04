import type { IncomingMessage, ServerResponse } from "node:http";
import { HttpError } from "../models/errors.ts";
import { isJsonValue } from "../models/json.ts";
import type { JsonValue } from "../models/json.ts";

export const MAX_BODY_BYTES = 1024 * 1024;

// Raw request path without the query string, decoded. Parsed from
// request.url directly instead of the URL class, because URL normalizes
// dot segments (including their percent-encoded forms) before a
// traversal guard could see them.
export function requestPathname(request: IncomingMessage): string {
  const raw = request.url ?? "/";
  const withoutQuery = raw.split("?")[0] ?? "/";
  return decodeURIComponent(withoutQuery);
}

export function sendJson(response: ServerResponse, status: number, payload: JsonValue): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

// Typed error payload, same shape on every endpoint:
// {"error": {"code": string, "message": string}}.
export function sendError(response: ServerResponse, error: HttpError): void {
  sendJson(response, error.status, { error: { code: error.code, message: error.message } });
}

export async function readJsonBody(
  request: IncomingMessage,
  limitBytes: number,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total > limitBytes) {
      throw new HttpError(413, "payload-too-large", `body exceeds ${limitBytes} bytes`);
    }
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text === "") {
    throw new HttpError(400, "empty-body", "request body is empty");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (error) {
    throw new HttpError(400, "invalid-json", "request body is not valid JSON", {
      cause: error,
    });
  }
  if (!isJsonValue(payload)) {
    throw new HttpError(400, "invalid-json", "request body is not a JSON value");
  }
  return payload;
}
