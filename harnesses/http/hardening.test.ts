import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { healthRouteHandler } from "../../server/infrastructure/routes/health.ts";
import { HTTP_STATUS_OK, MAX_BODY_BYTES, readJsonBody, sendJson, SECURITY_HEADERS } from "../../server/infrastructure/http.ts";
import { setLogSink } from "../../server/infrastructure/logger.ts";
import type { LogCall } from "../../server/infrastructure/logger.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { RouteHandler, RouteKey } from "../../server/infrastructure/router.ts";

// Server hardening (issue 24), asserted over the wire: HEAD answers
// like GET on every served path with no body; an unknown asset-like
// path never answers the SPA fallback; the MIME table, cache policies,
// robots.txt and sitemap.xml are served as real files; and every
// response - JSON, static, 404, 405 - carries the security headers
// defined exactly once in http.ts.

const HEALTH_ROUTE: RouteKey = "GET /api/health";
const ECHO_ROUTE: RouteKey = "POST /api/echo";

/** Test-only POST route, to observe the 405 of a HEAD on a POST-only resource. */
const echoRouteHandler: RouteHandler = async ({ request, response }) => {
  const payload = await readJsonBody({ request, limitBytes: MAX_BODY_BYTES });
  sendJson({ response, status: HTTP_STATUS_OK, payload: { echoed: payload } });
};

interface ProbeResult {
  readonly status: number;
  readonly body: string;
  readonly headers: Record<string, string | string[] | undefined>;
}

interface ProbeOptions {
  readonly port: number;
  readonly path: string;
  readonly method?: string;
  readonly accept?: string;
}

function probe(options: ProbeOptions): Promise<ProbeResult> {
  const { port, path, method = "GET", accept } = options;
  return new Promise((resolve, reject) => {
    const clientRequest = request(
      { host: "127.0.0.1", port, path, method, headers: accept === undefined ? {} : { accept } },
      (response: IncomingMessage) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            headers: { ...response.headers },
          }),
        );
      },
    );
    clientRequest.on("error", reject);
    clientRequest.end();
  });
}

/** The single security header value the hardening pins; the full map is asserted as a whole. */
const EXPECTED_SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": SECURITY_HEADERS["content-security-policy"] ?? "",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
};

void describe("HTTP server hardening (issue 24)", () => {
  const staticRoot = mkdtempSync(join(tmpdir(), "hardening-root-"));
  writeFileSync(join(staticRoot, "index.html"), '<div id="root"></div>');
  writeFileSync(join(staticRoot, "robots.txt"), "User-agent: *\nAllow: /\n");
  writeFileSync(join(staticRoot, "sitemap.xml"), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"/>\n');
  writeFileSync(join(staticRoot, "favicon.svg"), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  writeFileSync(join(staticRoot, "styles.css"), "body { margin: 0 }");
  writeFileSync(join(staticRoot, "og-image.png"), "not-a-real-png-but-a-static-file");
  mkdirSync(join(staticRoot, "assets"));
  writeFileSync(join(staticRoot, "assets", "app-9f3c21.js"), "console.log('built');");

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

  void it("answers HEAD like GET on every served path, with no body", async () => {
    const health = await probe({ port, path: "/api/health", method: "HEAD" });
    assert.equal(health.status, 200);
    assert.equal(health.body, "");
    assert.equal(health.headers["content-type"], "application/json; charset=utf-8");
    const index = await probe({ port, path: "/", method: "HEAD" });
    assert.equal(index.status, 200);
    assert.equal(index.body, "");
    assert.match(String(index.headers["content-type"]), /text\/html/);
    // The SPA fallback also answers HEAD: a document request on the
    // client-side /review route gets the shell, headers only.
    const review = await probe({ port, path: "/review", method: "HEAD", accept: "text/html" });
    assert.equal(review.status, 200);
    assert.equal(review.body, "");
    const asset = await probe({ port, path: "/assets/app-9f3c21.js", method: "HEAD" });
    assert.equal(asset.status, 200);
    assert.equal(asset.body, "");
  });

  void it("answers HEAD on a POST-only route with the truthful 405", async () => {
    const result = await probe({ port, path: "/api/echo", method: "HEAD" });
    assert.equal(result.status, 405);
    assert.equal(result.headers.allow, "POST");
  });

  void it("never answers HTML on an unknown asset-like path", async () => {
    // A dot in the last segment marks an asset request: 404 even for a
    // browser document Accept header, never the SPA fallback.
    const missingAsset = await probe({ port, path: "/missing.js", accept: "text/html,application/xhtml+xml" });
    assert.equal(missingAsset.status, 404);
    assert.match(missingAsset.body, /"code":"not-found"/);
    const missingHead = await probe({ port, path: "/missing.js", method: "HEAD", accept: "text/html" });
    assert.equal(missingHead.status, 404);
    assert.equal(missingHead.body, "");
    // A non-asset document request still falls back to the shell.
    const document = await probe({ port, path: "/review", accept: "text/html" });
    assert.equal(document.status, 200);
    assert.match(document.body, /id="root"/);
  });

  void it("serves robots.txt and sitemap.xml as real static files", async () => {
    const robots = await probe({ port, path: "/robots.txt" });
    assert.equal(robots.status, 200);
    assert.equal(robots.headers["content-type"], "text/plain; charset=utf-8");
    assert.match(robots.body, /Allow: \//);
    assert.equal(robots.headers["cache-control"], "no-cache");
    const sitemap = await probe({ port, path: "/sitemap.xml" });
    assert.equal(sitemap.status, 200);
    assert.equal(sitemap.headers["content-type"], "application/xml; charset=utf-8");
    assert.equal(sitemap.headers["cache-control"], "no-cache");
    assert.match(sitemap.body, /urlset/);
  });

  void it("caches fingerprinted assets as immutable and revalidates the rest", async () => {
    const asset = await probe({ port, path: "/assets/app-9f3c21.js" });
    assert.equal(asset.status, 200);
    assert.equal(asset.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.equal(asset.headers["content-type"], "text/javascript; charset=utf-8");
    const index = await probe({ port, path: "/" });
    assert.equal(index.headers["cache-control"], "no-cache");
  });

  void it("serves the MIME table of the build output", async () => {
    const css = await probe({ port, path: "/styles.css" });
    assert.equal(css.headers["content-type"], "text/css; charset=utf-8");
    const svg = await probe({ port, path: "/favicon.svg" });
    assert.equal(svg.headers["content-type"], "image/svg+xml");
    const png = await probe({ port, path: "/og-image.png" });
    assert.equal(png.headers["content-type"], "image/png");
  });

  void it("carries the security headers on every response, exactly once", async () => {
    for (const result of await Promise.all([
      probe({ port, path: "/api/health" }),
      probe({ port, path: "/" }),
      probe({ port, path: "/missing.js" }),
      probe({ port, path: "/api/echo", method: "POST" }),
    ])) {
      for (const [name, value] of Object.entries(EXPECTED_SECURITY_HEADERS)) {
        assert.deepEqual(result.headers[name], value, `header ${name} on ${result.status}`);
      }
    }
  });

  void it("pins the full security header map as the single source of truth", async () => {
    assert.equal(Object.keys(SECURITY_HEADERS).length, 4);
    assert.equal(
      SECURITY_HEADERS["content-security-policy"],
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' https://api.github.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    );
    const result = await probe({ port, path: "/api/health" });
    assert.equal(result.headers["content-security-policy"], SECURITY_HEADERS["content-security-policy"]);
  });

  void it("narrates a HEAD request with its real method", async () => {
    events.length = 0;
    await probe({ port, path: "/api/health", method: "HEAD" });
    const requestEvents = events.filter((entry) => entry.event === "http.request");
    assert.equal(requestEvents.length, 1);
    assert.deepEqual(requestEvents[0]?.fields, { method: "HEAD", pathname: "/api/health" });
  });
});
