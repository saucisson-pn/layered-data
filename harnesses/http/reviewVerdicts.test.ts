import assert from "node:assert/strict";
import { testAuthDeps } from "../server/authStubs.ts";
import { after, before, describe, it } from "node:test";
import { request } from "node:http";
import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CALLBACK_ROUTE_KEY,
  CREATE_USER_ROUTE_KEY,
  HEALTH_ROUTE_KEY,
  LIST_ADMIN_USERS_ROUTE_KEY,
  LIST_REVIEW_VERDICTS_ROUTE_KEY,
  LOGIN_ROUTE_KEY,
  LOGOUT_ROUTE_KEY,
  ME_ROUTE_KEY,
  RECORD_REVIEW_VERDICTS_ROUTE_KEY,
  REVOKE_ADMIN_USER_ROUTE_KEY,
  buildRouteTable,
} from "../../server/infrastructure/routes/table.ts";
import { setLogSink } from "../../server/infrastructure/logger.ts";
import type { LogCall } from "../../server/infrastructure/logger.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import type { StateStore } from "../../server/services/ports.ts";

// Wire tests of the /api/review-verdicts endpoints (issue 08): the
// acceptance scenario - a test proposed by a toy PR is recorded through
// POST, read back through GET (the developer agent's read path), and
// still readable from a fresh server instance over the same store, i.e.
// after a restart over a durable store (issue 06). Plus the truthful
// 400/409/405 codes, the flag gating, the route table and the pinned
// log events.

const VERDICTS_PATH = "/api/review-verdicts";
const HEALTH_PATH = "/api/health";

interface ProbeResult {
  status: number;
  body: string;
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
          allow: response.headers.allow,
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

/** Boots one app server on an ephemeral loopback port. */
function bootServer(options: {
  readonly store: StateStore;
  readonly dailyReviewEnabled: boolean;
}): Promise<BootedServer> {
  const staticRoot = mkdtempSync(join(tmpdir(), "static-root-"));
  const server = createAppServer({
    routes: buildRouteTable({ ...testAuthDeps(), dailyReviewEnabled: options.dailyReviewEnabled }),
    context: { store: options.store },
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

/** Stops one booted server and removes its static root. */
function stopServer(booted: BootedServer): Promise<void> {
  return new Promise((resolve) => {
    booted.server.close(() => {
      rmSync(booted.staticRoot, { recursive: true, force: true });
      resolve();
    });
  });
}

const TOY_REFUSED_VERDICT = {
  test_id: "pr-110-1",
  pull_request: 110,
  verdict: "refused",
  reason: "the copy reads wrong on the deployed daily",
};

void describe("review verdicts API", () => {
  const store = createMemoryStore();
  const events: LogCall[] = [];
  let first: BootedServer;
  let restarted: BootedServer | undefined;

  before(async () => {
    setLogSink((call) => {
      events.push(call);
    });
    first = await bootServer({ store, dailyReviewEnabled: true });
  });

  after(async () => {
    setLogSink(undefined);
    await stopServer(first);
    if (restarted !== undefined) {
      await stopServer(restarted);
    }
  });

  void it("builds the route table behind the flag", () => {
    const authKeys = [LOGIN_ROUTE_KEY, CALLBACK_ROUTE_KEY, ME_ROUTE_KEY, LOGOUT_ROUTE_KEY];
    // The user surface of issue 28 is always registered: the consent
    // route is public, the admin routes are credential-checked.
    const userKeys = [CREATE_USER_ROUTE_KEY, LIST_ADMIN_USERS_ROUTE_KEY, REVOKE_ADMIN_USER_ROUTE_KEY];
    const off = buildRouteTable({ ...testAuthDeps(), dailyReviewEnabled: false });
    assert.deepEqual([...off.keys()], [HEALTH_ROUTE_KEY, ...authKeys, ...userKeys]);
    const on = buildRouteTable({ ...testAuthDeps(), dailyReviewEnabled: true });
    assert.deepEqual([...on.keys()], [
      HEALTH_ROUTE_KEY,
      ...authKeys,
      ...userKeys,
      LIST_REVIEW_VERDICTS_ROUTE_KEY,
      RECORD_REVIEW_VERDICTS_ROUTE_KEY,
    ]);
  });

  void it("records a toy PR's proposed test verdict with a truthful 201 and server stamp", async () => {
    const result = await probe({
      port: first.port,
      path: VERDICTS_PATH,
      method: "POST",
      body: JSON.stringify(TOY_REFUSED_VERDICT),
    });
    assert.equal(result.status, 201);
    const payload: unknown = JSON.parse(result.body);
    const verdict = (payload as { verdict: Record<string, unknown> }).verdict;
    assert.equal(verdict.schema_version, 1);
    assert.equal(verdict.test_id, "pr-110-1");
    assert.equal(verdict.pull_request, 110);
    assert.equal(verdict.verdict, "refused");
    assert.equal(verdict.reason, "the copy reads wrong on the deployed daily");
    assert.match(String(verdict.decided_at), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  void it("rejects a second verdict for the same test with a typed 409", async () => {
    const result = await probe({
      port: first.port,
      path: VERDICTS_PATH,
      method: "POST",
      body: JSON.stringify({ ...TOY_REFUSED_VERDICT, verdict: "accepted", reason: null }),
    });
    assert.equal(result.status, 409);
    assert.deepEqual(JSON.parse(result.body), {
      error: { code: "verdict-already-recorded", message: "a verdict is already recorded for pr-110-1" },
    });
  });

  void it("rejects a refusal without a reason with a typed 400", async () => {
    const result = await probe({
      port: first.port,
      path: VERDICTS_PATH,
      method: "POST",
      body: JSON.stringify({ test_id: "pr-110-2", pull_request: 110, verdict: "refused" }),
    });
    assert.equal(result.status, 400);
    const payload: unknown = JSON.parse(result.body);
    assert.equal((payload as { error: { code: string } }).error.code, "invalid-verdict");
  });

  void it("rejects a non-JSON body with the generic typed 400", async () => {
    const result = await probe({ port: first.port, path: VERDICTS_PATH, method: "POST", body: "{nope" });
    assert.equal(result.status, 400);
    assert.match(result.body, /"code":"invalid-json"/);
  });

  void it("answers a wrong verb with 405 and the allow header", async () => {
    const result = await probe({ port: first.port, path: VERDICTS_PATH, method: "PUT", body: "{}" });
    assert.equal(result.status, 405);
    assert.equal(result.allow, "GET, HEAD, POST");
  });

  void it("lists the recorded verdicts for the agent read path, paginated", async () => {
    const result = await probe({ port: first.port, path: VERDICTS_PATH });
    assert.equal(result.status, 200);
    const payload: unknown = JSON.parse(result.body);
    const page = payload as { verdicts: Record<string, unknown>[]; total: number; limit: number; offset: number };
    assert.equal(page.total, 1);
    assert.equal(page.limit, 50);
    assert.equal(page.offset, 0);
    assert.equal(page.verdicts.length, 1);
    assert.equal(page.verdicts[0]?.test_id, "pr-110-1");
    assert.equal(page.verdicts[0]?.verdict, "refused");
  });

  void it("honours limit and offset and rejects malformed pagination with 400", async () => {
    for (const testId of ["pr-110-2", "pr-110-3"]) {
      const posted = await probe({
        port: first.port,
        path: VERDICTS_PATH,
        method: "POST",
        body: JSON.stringify({ test_id: testId, pull_request: 110, verdict: "accepted" }),
      });
      assert.equal(posted.status, 201);
    }
    const page = await probe({ port: first.port, path: `${VERDICTS_PATH}?limit=1&offset=1` });
    assert.equal(page.status, 200);
    const payload: unknown = JSON.parse(page.body);
    const slice = payload as { verdicts: Record<string, unknown>[]; total: number; limit: number; offset: number };
    assert.equal(slice.total, 3);
    assert.equal(slice.limit, 1);
    assert.equal(slice.offset, 1);
    assert.deepEqual(slice.verdicts.map((verdict) => verdict.test_id), ["pr-110-2"]);
    for (const bad of ["?limit=0", "?limit=201", "?limit=abc", "?offset=-1"]) {
      const rejected = await probe({ port: first.port, path: `${VERDICTS_PATH}${bad}` });
      assert.equal(rejected.status, 400);
      assert.deepEqual(JSON.parse(rejected.body), {
        error: { code: "invalid-pagination", message: bad.includes("limit=abc") || bad.includes("offset=-1") ? `${bad.includes("limit") ? "limit" : "offset"} must be a non-negative integer` : "limit must be between 1 and 200" },
      });
    }
  });

  void it("pins the narration events of record and list", () => {
    const recorded = events.find((call) => call.event === "review.verdict.recorded");
    assert.notEqual(recorded, undefined);
    assert.equal(recorded?.level, "INFO");
    assert.deepEqual(recorded?.fields, { testId: "pr-110-1", pullRequest: 110, verdict: "refused" });
    const listed = events.find((call) => call.event === "review.verdicts.listed");
    assert.notEqual(listed, undefined);
    assert.equal(listed?.level, "DEBUG");
    assert.deepEqual(listed?.fields, { count: 1, total: 1, limit: 50, offset: 0 });
  });

  void it("keeps the verdict readable from a fresh server over the same store (restart)", async () => {
    // The acceptance scenario's last step, self-contained in its own
    // store: record one verdict, stop the server, boot a new one over
    // the same store - what a restart over the durable store of
    // issue 06 sees - and read the exact page back.
    const restartStore = createMemoryStore();
    const before = await bootServer({ store: restartStore, dailyReviewEnabled: true });
    const posted = await probe({
      port: before.port,
      path: VERDICTS_PATH,
      method: "POST",
      body: JSON.stringify({ test_id: "pr-210-1", pull_request: 210, verdict: "accepted" }),
    });
    assert.equal(posted.status, 201);
    await stopServer(before);
    restarted = await bootServer({ store: restartStore, dailyReviewEnabled: true });
    const result = await probe({ port: restarted.port, path: `${VERDICTS_PATH}?limit=1` });
    assert.equal(result.status, 200);
    const payload: unknown = JSON.parse(result.body);
    const page = payload as { verdicts: Record<string, unknown>[]; total: number; limit: number };
    assert.equal(page.total, 1);
    assert.equal(page.limit, 1);
    assert.equal(page.verdicts.length, 1);
    assert.equal(page.verdicts[0]?.test_id, "pr-210-1");
    assert.equal(page.verdicts[0]?.verdict, "accepted");
  });

  void it("leaves the verdict endpoints inert when the flag is off", async () => {
    const offServer = await bootServer({ store: createMemoryStore(), dailyReviewEnabled: false });
    try {
      const health = await probe({ port: offServer.port, path: HEALTH_PATH });
      assert.equal(health.status, 200);
      const verdicts = await probe({ port: offServer.port, path: VERDICTS_PATH });
      assert.equal(verdicts.status, 404);
      assert.deepEqual(JSON.parse(verdicts.body), {
        error: { code: "not-found", message: "unknown API route" },
      });
    } finally {
      await stopServer(offServer);
    }
  });
});
