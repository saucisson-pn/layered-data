import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { healthRouteHandler } from "../../server/infrastructure/routes/health.ts";
import { HTTP_STATUS_OK, MAX_BODY_BYTES, readJsonBody, sendJson } from "../../server/infrastructure/http.ts";
import { setLogSink } from "../../server/infrastructure/logger.ts";
import type { LogCall } from "../../server/infrastructure/logger.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { RouteHandler, RouteKey } from "../../server/infrastructure/router.ts";

// Boots the real node:http adapter on an ephemeral loopback port and
// asserts the wire behavior: the health route, truthful status codes
// and the typed error payload, body reading (400/413/echo), static
// serving with the traversal guard, GET-only statics, and the
// structured request log events.

const HEALTH_ROUTE: RouteKey = "GET /api/health";
const HEALTH_PATH = "/api/health";
const ECHO_ROUTE: RouteKey = "POST /api/echo";

/** Test-only echo route, so readJsonBody is exercised over real HTTP. */
const echoRouteHandler: RouteHandler = async ({ request, response }) => {
  const payload = await readJsonBody({ request, limitBytes: MAX_BODY_BYTES });
  sendJson({ response, status: HTTP_STATUS_OK, payload: { echoed: payload } });
};

interface ProbeResult {
  status: number;
  body: string;
  contentType: string | undefined;
  allow: string | undefined;
}

interface ProbeOptions {
  readonly port: number;
  readonly path: string;
  readonly method?: string;
  readonly body?: string;
}

function probe(options: ProbeOptions): Promise<ProbeResult> {
  const { port, path, method = "GET", body } = options;
  return new Promise((resolve, reject) => {
    const clientRequest = request({ host: "127.0.0.1", port, path, method }, (response: IncomingMessage) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () =>
        resolve({
          status: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
          contentType: response.headers["content-type"],
          allow: response.headers.allow,
        }),
      );
    });
    clientRequest.on("error", reject);
    clientRequest.end(body);
  });
}

void describe("HTTP server adapter", () => {
  const staticRoot = mkdtempSync(join(tmpdir(), "static-root-"));
  writeFileSync(join(staticRoot, "index.html"), '<div id="root"></div>');
  const store = createMemoryStore();
  const routes = new Map<RouteKey, RouteHandler>([
    [HEALTH_ROUTE, healthRouteHandler],
    [ECHO_ROUTE, echoRouteHandler],
  ]);
  const server: Server = createAppServer({ routes, context: { store }, staticRoot });
  const events: LogCall[] = [];
  let port = 0;

  before(async () => {
    setLogSink((call) => {
      events.push(call);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.notEqual(address, null);
    assert.equal(typeof address, "object");
    // Justification: the server was just bound to a TCP port, so the
    // address is an AddressInfo object with a numeric port.
    port = (address as { port: number }).port;
  });

  after(() => {
    setLogSink(undefined);
    server.close();
    rmSync(staticRoot, { recursive: true, force: true });
  });

  void it("serves the health route with the wired store kind", async () => {
    const result = await probe({ port, path: HEALTH_PATH });
    assert.equal(result.status, HTTP_STATUS_OK);
    assert.deepEqual(JSON.parse(result.body), { status: "ok", store: "memory" });
    assert.equal(result.contentType, "application/json; charset=utf-8");
  });

  void it("answers unknown API routes with a truthful typed 404", async () => {
    const result = await probe({ port, path: "/api/nope" });
    assert.equal(result.status, 404);
    assert.deepEqual(JSON.parse(result.body), {
      error: { code: "not-found", message: "unknown API route" },
    });
  });

  void it("answers a wrong verb with 405 and the allow header", async () => {
    const result = await probe({ port, path: HEALTH_PATH, method: "POST" });
    assert.equal(result.status, 405);
    assert.equal(result.allow, "GET, HEAD");
  });

  void it("answers malformed percent-encoding with a truthful 400", async () => {
    const result = await probe({ port, path: "/%" });
    assert.equal(result.status, 400);
    assert.match(result.body, /"code":"malformed-path"/);
  });

  void it("reads a JSON body and echoes it", async () => {
    const result = await probe({ port, path: "/api/echo", method: "POST", body: JSON.stringify({ hello: "world" }) });
    assert.equal(result.status, HTTP_STATUS_OK);
    assert.deepEqual(JSON.parse(result.body), { echoed: { hello: "world" } });
  });

  void it("rejects an empty body, invalid JSON and an oversized body truthfully", async () => {
    const empty = await probe({ port, path: "/api/echo", method: "POST", body: "" });
    assert.equal(empty.status, 400);
    assert.match(empty.body, /"code":"empty-body"/);
    const invalid = await probe({ port, path: "/api/echo", method: "POST", body: "{nope" });
    assert.equal(invalid.status, 400);
    assert.match(invalid.body, /"code":"invalid-json"/);
    const oversized = await probe({
      port,
      path: "/api/echo",
      method: "POST",
      body: `"${"x".repeat(MAX_BODY_BYTES)}"`,
    });
    assert.equal(oversized.status, 413);
    assert.match(oversized.body, /"code":"payload-too-large"/);
  });

  void it("serves the built frontend and guards path traversal", async () => {
    const index = await probe({ port, path: "/" });
    assert.equal(index.status, 200);
    assert.match(index.contentType ?? "", /text\/html/);
    assert.match(index.body, /id="root"/);
    // Encoded dot segments survive URL parsing and are decoded before
    // the resolve guard, which is the actual traversal vector.
    const traversal = await probe({ port, path: "/%2e%2e/%2e%2e/etc/passwd" });
    assert.equal(traversal.status, 403);
    const missing = await probe({ port, path: "/missing.js" });
    assert.equal(missing.status, 404);
  });

  void it("serves index.html for document requests on unknown non-API paths (SPA fallback)", async () => {
    const withAccept = (options: { readonly path: string; readonly accept: string }): Promise<ProbeResult> =>
      new Promise((resolvePromise, rejectPromise) => {
        const clientRequest = request({ host: "127.0.0.1", port, path: options.path, method: "GET", headers: { accept: options.accept } }, (response: IncomingMessage) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk: Buffer) => chunks.push(chunk));
          response.on("end", () =>
            resolvePromise({
              status: response.statusCode ?? 0,
              body: Buffer.concat(chunks).toString("utf8"),
              contentType: response.headers["content-type"],
              allow: undefined,
            }),
          );
        });
        clientRequest.on("error", rejectPromise);
        clientRequest.end();
      });
    // A browser document request on the client-side /review route gets the app.
    const review = await withAccept({ path: "/review", accept: "text/html,application/xhtml+xml" });
    assert.equal(review.status, 200);
    assert.match(review.contentType ?? "", /text\/html/);
    assert.match(review.body, /id="root"/);
    // An API path never falls back, even with a browser Accept header.
    const apiMissing = await withAccept({ path: "/api/no-such-route", accept: "text/html" });
    assert.equal(apiMissing.status, 404);
    // A non-document request for a missing asset stays a truthful 404.
    const assetMissing = await withAccept({ path: "/missing.js", accept: "*/*" });
    assert.equal(assetMissing.status, 404);
  });

  void it("answers a non-GET verb on a static path with 405", async () => {
    const result = await probe({ port, path: "/", method: "POST" });
    assert.equal(result.status, 405);
    assert.equal(result.allow, "GET, HEAD");
  });

  void it("narrates each request with a structured DEBUG event", async () => {
    events.length = 0;
    await probe({ port, path: HEALTH_PATH });
    const requestEvents = events.filter((entry) => entry.event === "http.request");
    assert.equal(requestEvents.length, 1);
    assert.equal(requestEvents[0]?.level, "DEBUG");
    assert.deepEqual(requestEvents[0]?.fields, { method: "GET", pathname: HEALTH_PATH });
  });
});
