import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testAuthDeps } from "../server/authStubs.ts";
import { buildRouteTable } from "../../server/infrastructure/routes/table.ts";
import { setLogSink } from "../../server/infrastructure/logger.ts";
import type { LogCall } from "../../server/infrastructure/logger.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { createRateLimiter } from "../../server/services/rateLimit.ts";
import type { StateStore } from "../../server/services/ports.ts";

// Wire tests of the per-identity rate limit (issue 25) on the two
// /api/review-verdicts routes: a tight budget (3 requests per 60 s)
// over an injectable clock, asserted through real HTTP - the fourth
// request answers a typed 429 rate-limited with a Retry-After header,
// GET and POST share one budget per route scope, the window rolls over,
// and a second server instance over the same store shares the budget
// (the counters live in the store, not in the process).

const VERDICTS_PATH = "/api/review-verdicts";
const LIMIT = 3;
const WINDOW_SECONDS = 60;

interface ProbeResult {
  readonly status: number;
  readonly body: string;
  readonly retryAfter: string | undefined;
}

function probe(options: {
  readonly port: number;
  readonly path: string;
  readonly method?: string;
  readonly body?: string;
}): Promise<ProbeResult> {
  const { port, path, method = "GET", body } = options;
  return new Promise((resolve, reject) => {
    const clientRequest = request({ host: "127.0.0.1", port, path, method }, (response: IncomingMessage) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () =>
        resolve({
          status: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
          retryAfter: response.headers["retry-after"],
        }),
      );
    });
    clientRequest.on("error", reject);
    clientRequest.end(body);
  });
}

interface BootedServer {
  readonly server: Server;
  readonly port: number;
  readonly staticRoot: string;
}

/** Boots one app server whose verdict routes share the given limiter and store. */
function bootServer(options: { readonly store: StateStore; readonly clock: () => number }): Promise<BootedServer> {
  const staticRoot = mkdtempSync(join(tmpdir(), "static-root-"));
  const { store, clock } = options;
  const server = createAppServer({
    routes: buildRouteTable({
      ...testAuthDeps({ store }),
      dailyReviewEnabled: true,
      rateLimiter: createRateLimiter({ store, limit: LIMIT, windowSeconds: WINDOW_SECONDS, now: clock }),
    }),
    context: { store },
    staticRoot,
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      assert.notEqual(address, null);
      assert.equal(typeof address, "object");
      // Justification: the server was just bound to a TCP port, so the
      // address is an AddressInfo object with a numeric port.
      resolve({ server, port: (address as { port: number }).port, staticRoot });
    });
  });
}

function stopServer(booted: BootedServer): Promise<void> {
  return new Promise((resolve) => {
    booted.server.close(() => {
      rmSync(booted.staticRoot, { recursive: true, force: true });
      resolve();
    });
  });
}

void describe("rate limiting on the review-verdicts routes", () => {
  const store = createMemoryStore();
  let clock = 1000;
  const readClock = (): number => clock;
  const events: LogCall[] = [];
  let first: BootedServer;
  let second: BootedServer | undefined;

  before(async () => {
    setLogSink((call) => {
      events.push(call);
    });
    first = await bootServer({ store, clock: readClock });
  });

  after(async () => {
    setLogSink(undefined);
    await stopServer(first);
    if (second !== undefined) {
      await stopServer(second);
    }
  });

  void it("spends the per-identity budget then answers a typed 429 with Retry-After", async () => {
    for (let index = 1; index <= LIMIT; index += 1) {
      const posted = await probe({
        port: first.port,
        path: VERDICTS_PATH,
        method: "POST",
        body: JSON.stringify({ test_id: `pr-310-${index}`, pull_request: 310, verdict: "accepted" }),
      });
      assert.equal(posted.status, 201);
    }
    // clock = 1000 sits in the window [960, 1020): 20 seconds remain.
    const fourth = await probe({
      port: first.port,
      path: VERDICTS_PATH,
      method: "POST",
      body: JSON.stringify({ test_id: "pr-310-4", pull_request: 310, verdict: "accepted" }),
    });
    assert.equal(fourth.status, 429);
    assert.equal(fourth.retryAfter, "20");
    assert.deepEqual(JSON.parse(fourth.body), {
      error: {
        code: "rate-limited",
        message: "too many requests on this route, retry after 20 seconds",
      },
    });
  });

  void it("counts GET and POST in one per-route budget", async () => {
    const listed = await probe({ port: first.port, path: VERDICTS_PATH });
    assert.equal(listed.status, 429);
    assert.equal(listed.retryAfter, "20");
  });

  void it("leaves the other routes free of the limit", async () => {
    // /auth/me stays outside the limited scope: it still answers after
    // the verdict budget is spent.
    const me = await probe({ port: first.port, path: "/auth/me" });
    assert.equal(me.status, 200);
    assert.equal((JSON.parse(me.body) as { subject: string }).subject, "dev-local");
  });

  void it("allows the identity again once the window rolls over", async () => {
    clock = 1020;
    const afterWindow = await probe({
      port: first.port,
      path: VERDICTS_PATH,
      method: "POST",
      body: JSON.stringify({ test_id: "pr-310-5", pull_request: 310, verdict: "accepted" }),
    });
    assert.equal(afterWindow.status, 201);
    const listed = await probe({ port: first.port, path: VERDICTS_PATH });
    assert.equal(listed.status, 200);
    assert.equal((JSON.parse(listed.body) as { total: number }).total, 4);
  });

  void it("shares the budget across server instances through the store", async () => {
    // A second instance over the same store sees the counters written
    // by the first: the budget is process-independent (issue 25's
    // "shared across instances" clause). Window 17 already holds the
    // two requests of the rollover test, so exactly one more fits.
    clock = 1021;
    second = await bootServer({ store, clock: readClock });
    const posted = await probe({
      port: second.port,
      path: VERDICTS_PATH,
      method: "POST",
      body: JSON.stringify({ test_id: "pr-310-6", pull_request: 310, verdict: "accepted" }),
    });
    assert.equal(posted.status, 201);
    // The same request through the FIRST instance meets the shared 429.
    const fromFirst = await probe({
      port: first.port,
      path: VERDICTS_PATH,
      method: "POST",
      body: JSON.stringify({ test_id: "pr-310-7", pull_request: 310, verdict: "accepted" }),
    });
    assert.equal(fromFirst.status, 429);
    assert.equal(fromFirst.retryAfter, "59");
    const fromSecond = await probe({ port: second.port, path: VERDICTS_PATH });
    assert.equal(fromSecond.status, 429);
    assert.equal(fromSecond.retryAfter, "59");
  });

  void it("pins the narration event of a limited request", () => {
    const exceeded = events.filter((call) => call.event === "rate.limit.exceeded");
    assert.ok(exceeded.length >= 2);
    assert.equal(exceeded[0]?.level, "WARNING");
    assert.deepEqual(exceeded[0]?.fields, {
      subject: "dev-local",
      scope: "review-verdicts",
      retryAfterSeconds: 20,
    });
  });
});
