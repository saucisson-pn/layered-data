import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { healthRouteHandler } from "../../server/infrastructure/routes/health.ts";
import { HTTP_STATUS_OK } from "../../server/infrastructure/httpUtils.ts";
import { setLogSink } from "../../server/infrastructure/logger.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { RouteHandler, RouteKey } from "../../server/infrastructure/router.ts";

// Boots the real node:http adapter on an ephemeral loopback port and
// asserts the wire behavior: the health route, truthful status codes
// and the typed error payload, static serving, the traversal guard, and
// the structured request log events.

const HEALTH_ROUTE: RouteKey = "GET /api/health";
const HEALTH_PATH = "/api/health";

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
}

function probe(options: ProbeOptions): Promise<ProbeResult> {
  const { port, path, method = "GET" } = options;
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
    clientRequest.end();
  });
}

void describe("HTTP server adapter", () => {
  const staticRoot = mkdtempSync(join(tmpdir(), "static-root-"));
  writeFileSync(join(staticRoot, "index.html"), '<div id="root"></div>');
  const store = createMemoryStore();
  const routes = new Map<RouteKey, RouteHandler>([[HEALTH_ROUTE, healthRouteHandler]]);
  const server: Server = createAppServer({ routes, context: { store }, staticRoot });
  const events: Array<{ event: string; fields: Record<string, unknown> }> = [];
  let port = 0;

  before(async () => {
    setLogSink((event, fields) => {
      events.push({ event, fields });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.notEqual(address, null);
    assert.equal(typeof address, "object");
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
    assert.equal(result.allow, "GET");
  });

  void it("answers malformed percent-encoding with a truthful 400", async () => {
    const result = await probe({ port, path: "/%" });
    assert.equal(result.status, 400);
    assert.match(result.body, /"code":"malformed-path"/);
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

  void it("narrates each request with a structured log event", async () => {
    events.length = 0;
    await probe({ port, path: HEALTH_PATH });
    const requestEvents = events.filter((entry) => entry.event === "http.request");
    assert.equal(requestEvents.length, 1);
    assert.deepEqual(requestEvents[0]?.fields, { method: "GET", pathname: HEALTH_PATH });
  });
});
