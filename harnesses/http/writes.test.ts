import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { request } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import { after, before, describe, it } from "node:test";
import { testCorpus } from "../server/corpusStubs.ts";
import { buildRouteTable } from "../../server/infrastructure/routes/table.ts";
import { createAppServer } from "../../server/infrastructure/server.ts";
import { createSessionStore } from "../../server/infrastructure/auth/sessions.ts";
import { createCredentialChecker } from "../../server/infrastructure/auth/credentials.ts";
import { createRateLimiter } from "../../server/services/rateLimit.ts";
import { createMemoryStore } from "../../server/infrastructure/store/memory.ts";
import { hashAccessCode } from "../../server/infrastructure/auth/accessCodes.ts";
import { accessCodeRecordToJson, accessCodeStoreKey, buildAccessCodeRecord, codeAccountSubject } from "../../server/models/accessCodes.ts";
import { setLogSink } from "../../server/infrastructure/logger.ts";
import type { AuthConfig } from "../../server/models/settings.ts";

// Wire tests of the write door (issue 29): PUT /api/layers/:name and
// POST /api/editor-sessions/gesture over a real loopback server, a
// real in-memory StateStore and the real credential checker - two
// personal access codes (issue 28) give the tests two distinct
// accounts. The door's truthful codes are pinned end to end: the
// anonymous 401 of the checker, the 400 of a name the grammar cannot
// write, the 403 on a built-in layer (the catalog fixture serves
// alpha and beta) and on another account's layer, the 201/200 pair
// of the first publication and the owner's replacement, the 400 of a
// source that is not exactly the named layer, the staging refusal
// with its verdicts, and the session gesture's 200/409/422 triple.

/** The auth config of the harness: enabled, no shared fallback, no admin override. */
const ENABLED_AUTH: AuthConfig = {
  disabled: false,
  issuer: "https://idp.example",
  clientId: "web-client",
  clientSecret: "web-secret",
  apiClientId: "api-client",
  apiClientSecret: "api-secret",
  allowedAudiences: ["web-client"],
  publicBaseUrl: undefined,
  cookieSecure: false,
  sessionTtlSeconds: 3600,
  sharedAccessCode: undefined,
  adminSubjects: undefined,
};

/** The fixed instant of the seeded code records. */
const NOW = "2026-12-11T15:00:00.000Z";

interface ProbeResult {
  readonly status: number;
  readonly body: string;
}

function probe(options: {
  readonly port: number;
  readonly path: string;
  readonly method?: string;
  readonly body?: string;
  readonly headers?: Record<string, string>;
}): Promise<ProbeResult> {
  const { port, path, method = "GET", body, headers = {} } = options;
  return new Promise((resolve, reject) => {
    const clientRequest = request({ host: "127.0.0.1", port, path, method, headers }, (response: IncomingMessage) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () =>
        resolve({
          status: response.statusCode ?? 0,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
    });
    clientRequest.on("error", reject);
    clientRequest.end(body);
  });
}

/** A source block that writes exactly one well-formed layer. */
function layerSource(name: string): string {
  return `layer ${name}\n  specification\n    ${name}\n      abstract answer\n`;
}

/** The write surface under test: one server, one store, two code accounts. */
interface WriteSurface {
  readonly server: Server;
  /** The x-access-code header value of the first account (alice). */
  readonly aliceCode: string;
  /** The x-access-code header value of the second account (bob). */
  readonly bobCode: string;
  /** The subject the first account resolves to. */
  readonly aliceSubject: string;
  /** The subject the second account resolves to. */
  readonly bobSubject: string;
  cleanup: () => void;
}

/** Boots the write surface over the corpus fixture (alpha, beta) and two personal codes. */
async function bootWriteSurface(): Promise<WriteSurface> {
  const corpus = testCorpus();
  const staticRoot = mkdtempSync(join(tmpdir(), "writes-static-"));
  const store = createMemoryStore();
  const sessions = createSessionStore({ store, ttlSeconds: 3600 });
  const checker = createCredentialChecker({ config: ENABLED_AUTH, store, sessions });
  const aliceCode = "writes-alice-1";
  const bobCode = "writes-bob-1";
  const aliceSubject = codeAccountSubject(hashAccessCode({ code: aliceCode }));
  const bobSubject = codeAccountSubject(hashAccessCode({ code: bobCode }));
  const seedCode = async (code: string) => {
    const hash = hashAccessCode({ code });
    await store.set({
      key: accessCodeStoreKey(hash),
      value: accessCodeRecordToJson(buildAccessCodeRecord({ subject: codeAccountSubject(hash), issuedAt: NOW })),
    });
  };
  await seedCode(aliceCode);
  await seedCode(bobCode);
  const routes = buildRouteTable({
    dailyReviewEnabled: false,
    auth: ENABLED_AUTH,
    checker,
    authRoutes: { sessions },
    rateLimiter: createRateLimiter({ store, limit: 120, windowSeconds: 60 }),
    corpus: corpus.catalog,
  });
  const server = createAppServer({ routes, context: { store }, staticRoot });
  return {
    server,
    aliceCode,
    bobCode,
    aliceSubject,
    bobSubject,
    cleanup: () => {
      rmSync(staticRoot, { recursive: true, force: true });
      corpus.cleanup();
    },
  };
}

void describe("the write door over real HTTP (issue 29)", () => {
  let surface: WriteSurface = {
    server: {} as Server,
    aliceCode: "",
    bobCode: "",
    aliceSubject: "",
    bobSubject: "",
    cleanup: () => {},
  };
  let port = 0;

  before(async () => {
    setLogSink(() => {});
    const booted = await bootWriteSurface();
    surface = booted;
    await new Promise<void>((resolve) => booted.server.listen(0, "127.0.0.1", resolve));
    port = (booted.server.address() as { port: number }).port;
  });

  after(async () => {
    await new Promise<void>((resolve) => surface.server.close(() => resolve()));
    surface.cleanup();
  });

  void describe("PUT /api/layers/:name", () => {
    void it("answers the anonymous caller with the checker's typed 401", async () => {
      const answer = await probe({
        port,
        path: "/api/layers/my-layer",
        method: "PUT",
        body: JSON.stringify({ source: layerSource("my-layer") }),
        headers: { "content-type": "application/json" },
      });
      assert.equal(answer.status, 401);
      assert.deepEqual(JSON.parse(answer.body), {
        error: {
          code: "unauthorized",
          message: "no acceptable credential: sid cookie, Bearer JWT, Bearer PAT or x-access-code header required",
        },
      });
    });

    void it("refuses a name the .ld grammar cannot write with 400 invalid-layer-name", async () => {
      const answer = await probe({
        port,
        path: "/api/layers/1abc",
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("1abc") }),
      });
      assert.equal(answer.status, 400);
      const payload = JSON.parse(answer.body) as { error: { code: string } };
      assert.equal(payload.error.code, "invalid-layer-name");
    });

    void it("refuses a built-in layer with 403 before any body is read", async () => {
      const answer = await probe({
        port,
        path: "/api/layers/alpha",
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("alpha") }),
      });
      assert.equal(answer.status, 403);
      const payload = JSON.parse(answer.body) as { error: { code: string; message: string } };
      assert.equal(payload.error.code, "forbidden");
      assert.ok(payload.error.message.includes("built-in"));
    });

    void it("publishes a fresh layer for the first account with 201", async () => {
      const answer = await probe({
        port,
        path: "/api/layers/my-layer",
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("my-layer") }),
      });
      assert.equal(answer.status, 201);
      const payload = JSON.parse(answer.body) as {
        schema_version: number;
        name: string;
        owner_subject: string;
        source: string;
        updated_at: string;
      };
      assert.equal(payload.schema_version, 1);
      assert.equal(payload.name, "my-layer");
      assert.equal(payload.owner_subject, surface.aliceSubject);
      assert.equal(payload.source, layerSource("my-layer"));
      assert.match(payload.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    });

    void it("answers the owner's replacement with 200 and a moved updated_at", async () => {
      const first = await probe({
        port,
        path: "/api/layers/replace-me",
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("replace-me") }),
      });
      assert.equal(first.status, 201);
      const second = await probe({
        port,
        path: "/api/layers/replace-me",
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("replace-me") }),
      });
      assert.equal(second.status, 200);
      const firstPayload = JSON.parse(first.body) as { updated_at: string };
      const secondPayload = JSON.parse(second.body) as { updated_at: string };
      assert.ok(secondPayload.updated_at >= firstPayload.updated_at);
    });

    void it("refuses another account's layer with 403 and keeps the owner", async () => {
      const answer = await probe({
        port,
        path: "/api/layers/my-layer",
        method: "PUT",
        headers: { "x-access-code": surface.bobCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("my-layer") }),
      });
      assert.equal(answer.status, 403);
      const payload = JSON.parse(answer.body) as { error: { code: string; message: string } };
      assert.equal(payload.error.code, "forbidden");
      assert.ok(payload.error.message.includes("another account"));
    });

    void it("refuses a source that does not write exactly the named layer with 400", async () => {
      const answer = await probe({
        port,
        path: "/api/layers/other-name",
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("not-other-name") }),
      });
      assert.equal(answer.status, 400);
      const payload = JSON.parse(answer.body) as { error: { code: string } };
      assert.equal(payload.error.code, "invalid-layer-source");
    });

    void it("refuses an unparseable source with 422 and the kernel diagnostics on the wire", async () => {
      const answer = await probe({
        port,
        path: "/api/layers/broken-layer",
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: "layer\n" }),
      });
      assert.equal(answer.status, 422);
      const payload = JSON.parse(answer.body) as {
        error: { code: string };
        verdicts: { code: string; diagnostic?: { code: string } }[];
      };
      assert.equal(payload.error.code, "staging-refused");
      assert.ok(payload.verdicts.length > 0);
      assert.equal(payload.verdicts[0]?.code, "source-diagnostic");
      assert.ok((payload.verdicts[0]?.diagnostic?.code ?? "").length > 0);
    });
  });

  void describe("POST /api/editor-sessions/gesture", () => {
    void it("answers the anonymous caller with the checker's typed 401", async () => {
      const answer = await probe({
        port,
        path: "/api/editor-sessions/gesture",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("draft-one"), base_version: 0 }),
      });
      assert.equal(answer.status, 401);
    });

    void it("refuses a malformed body with 400 invalid-gesture", async () => {
      const answer = await probe({
        port,
        path: "/api/editor-sessions/gesture",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: "  " }),
      });
      assert.equal(answer.status, 400);
      const payload = JSON.parse(answer.body) as { error: { code: string } };
      assert.equal(payload.error.code, "invalid-gesture");
    });

    void it("applies a gesture to a fresh session and answers the snapshot", async () => {
      const answer = await probe({
        port,
        path: "/api/editor-sessions/gesture",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("draft-one"), base_version: 0 }),
      });
      assert.equal(answer.status, 200);
      const payload = JSON.parse(answer.body) as {
        schema_version: number;
        subject: string;
        version: number;
        additions: { name: string }[];
      };
      assert.equal(payload.schema_version, 1);
      assert.equal(payload.subject, surface.aliceSubject);
      assert.equal(payload.version, 1);
      assert.deepEqual(payload.additions.map((addition) => addition.name), ["draft-one"]);
    });

    void it("answers a stale base_version with 409 and the current snapshot", async () => {
      const answer = await probe({
        port,
        path: "/api/editor-sessions/gesture",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("draft-two"), base_version: 0 }),
      });
      assert.equal(answer.status, 409);
      const payload = JSON.parse(answer.body) as {
        error: { code: string };
        session: { version: number; additions: { name: string }[] };
      };
      assert.equal(payload.error.code, "session-version-conflict");
      assert.equal(payload.session.version, 1);
      assert.deepEqual(payload.session.additions.map((addition) => addition.name), ["draft-one"]);
    });

    void it("refuses a gesture that claims a built-in layer with 422 built-in-occupied", async () => {
      const answer = await probe({
        port,
        path: "/api/editor-sessions/gesture",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("beta"), base_version: 1 }),
      });
      assert.equal(answer.status, 422);
      const payload = JSON.parse(answer.body) as {
        error: { code: string };
        verdicts: { code: string; layer?: string }[];
      };
      assert.equal(payload.error.code, "staging-refused");
      assert.deepEqual(payload.verdicts, [{ code: "built-in-occupied", layer: "beta" }]);
    });

    void it("keeps the second account's session independent of the first", async () => {
      const answer = await probe({
        port,
        path: "/api/editor-sessions/gesture",
        method: "POST",
        headers: { "x-access-code": surface.bobCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("bob-draft"), base_version: 0 }),
      });
      assert.equal(answer.status, 200);
      const payload = JSON.parse(answer.body) as { subject: string; version: number };
      assert.equal(payload.subject, surface.bobSubject);
      assert.equal(payload.version, 1);
    });
  });
});
