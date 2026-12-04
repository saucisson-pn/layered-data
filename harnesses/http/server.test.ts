import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { AddressInfo } from "node:net";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { healthRouteHandler } from "../../server/infrastructure/routes/health.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { RouteHandler, RouteKey } from "../../server/services/router.ts";

// Boots the real node:http adapter on an ephemeral loopback port and
// asserts the wire behavior: the health route, truthful status codes
// and the typed error payload, static serving, and the traversal
// guard.

interface ProbeResult {
  status: number;
  body: string;
  contentType: string | undefined;
  allow: string | undefined;
}

function probe(port: number, path: string, method = "GET"): Promise<ProbeResult> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, path, method },
      (response: IncomingMessage) => {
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
      },
    );
    req.on("error", reject);
    req.end();
  });
}

void describe("HTTP server adapter", () => {
  const staticRoot = mkdtempSync(join(tmpdir(), "static-root-"));
  writeFileSync(join(staticRoot, "index.html"), '<div id="root"></div>');
  const store = createMemoryStore();
  const routes = new Map<RouteKey, RouteHandler>([["GET /api/health", healthRouteHandler]]);
  const server: Server = createAppServer({ routes, context: { store }, staticRoot });
  let port = 0;

  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  after(() => {
    server.close();
    rmSync(staticRoot, { recursive: true, force: true });
  });

  void it("serves the health route with the wired store kind", async () => {
    const result = await probe(port, "/api/health");
    assert.equal(result.status, 200);
    assert.deepEqual(JSON.parse(result.body), { status: "ok", store: "memory" });
    assert.equal(result.contentType, "application/json; charset=utf-8");
  });

  void it("answers unknown API routes with a truthful typed 404", async () => {
    const result = await probe(port, "/api/nope");
    assert.equal(result.status, 404);
    assert.deepEqual(JSON.parse(result.body), {
      error: { code: "not-found", message: "unknown API route" },
    });
  });

  void it("answers a wrong verb with 405 and the allow header", async () => {
    const result = await probe(port, "/api/health", "POST");
    assert.equal(result.status, 405);
    assert.equal(result.allow, "GET");
  });

  void it("serves the built frontend and guards path traversal", async () => {
    const index = await probe(port, "/");
    assert.equal(index.status, 200);
    assert.match(index.contentType ?? "", /text\/html/);
    assert.match(index.body, /id="root"/);
    // Encoded dot segments survive URL parsing and are decoded before
    // the resolve guard, which is the actual traversal vector.
    const traversal = await probe(port, "/%2e%2e/%2e%2e/etc/passwd");
    assert.equal(traversal.status, 403);
    const missing = await probe(port, "/missing.js");
    assert.equal(missing.status, 404);
  });
});
