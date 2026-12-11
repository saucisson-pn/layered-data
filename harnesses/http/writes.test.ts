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
import { subjectNamespace } from "../../server/models/users.ts";
import { splitUserFormalismName } from "../../src/domain/formalismNames.ts";
import { setLogSink } from "../../server/infrastructure/logger.ts";
import type { AuthConfig } from "../../server/models/settings.ts";

// Wire tests of the write door (issues 29 and 30): PUT
// /api/layers/:owner/:name (@owner/name on the wire, ADR-0106) and
// POST /api/editor-sessions/gesture over a real loopback server, a
// real in-memory StateStore and the real credential checker - two
// personal access codes (issue 28) give the tests two distinct
// accounts. The door's truthful codes are pinned end to end: the
// anonymous 401 of the checker, the 400 of a segment the grammar
// cannot write, the 403 on another account's namespace, the 201/200
// pair of the first publication and the owner's replacement, the
// 400 of a source that is not exactly the named formalism, the
// staging refusal with its verdicts (the kernel diagnostics and the
// namespace-refused verdict of ADR-0106), the router's 405 on the
// bare-name space the kernel keeps for itself, and the session
// gesture's 200/409/422 triple.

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
  readonly allow: string | undefined;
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
          allow: response.headers.allow,
        }),
      );
    });
    clientRequest.on("error", reject);
    clientRequest.end(body);
  });
}

/**
 * A source block that writes exactly one well-formed layer: the
 * declaration carries the full formalism name (`@owner/name` for a
 * user formalism), the specification member carries the name segment
 * alone, the way the built-in corpus writes its bare names.
 */
function layerSource(formalismName: string): string {
  const segments = splitUserFormalismName(formalismName);
  const member = segments === null ? formalismName : segments.layer;
  return `layer ${formalismName}\n  specification\n    ${member}\n      abstract answer\n`;
}

/** The write surface under test: one server, one store, two code accounts. */
interface WriteSurface {
  readonly server: Server;
  /** The x-access-code header value of the first account. */
  readonly aliceCode: string;
  /** The x-access-code header value of the second account. */
  readonly bobCode: string;
  /** The subject the first account resolves to. */
  readonly aliceSubject: string;
  /** The subject the second account resolves to. */
  readonly bobSubject: string;
  /** The owner namespace of the first account's subject (ADR-0106). */
  readonly aliceNamespace: string;
  /** The owner namespace of the second account's subject. */
  readonly bobNamespace: string;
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
    aliceNamespace: subjectNamespace(aliceSubject),
    bobNamespace: subjectNamespace(bobSubject),
    cleanup: () => {
      rmSync(staticRoot, { recursive: true, force: true });
      corpus.cleanup();
    },
  };
}

void describe("the write door over real HTTP (issues 29 and 30)", () => {
  let surface: WriteSurface = {
    server: {} as Server,
    aliceCode: "",
    bobCode: "",
    aliceSubject: "",
    bobSubject: "",
    aliceNamespace: "",
    bobNamespace: "",
    cleanup: () => {},
  };
  let port = 0;

  /** The publish path of one formalism name under the first account's namespace. */
  const alicePath = (name: string): string => `/api/layers/@${surface.aliceNamespace}/${name}`;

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

  void describe("PUT /api/layers/:owner/:name", () => {
    void it("answers the anonymous caller with the checker's typed 401", async () => {
      const answer = await probe({
        port,
        path: alicePath("my-layer"),
        method: "PUT",
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/my-layer`) }),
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

    void it("refuses a name segment the .ld grammar cannot write with 400 invalid-layer-name", async () => {
      const answer = await probe({
        port,
        path: alicePath("1abc"),
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/1abc`) }),
      });
      assert.equal(answer.status, 400);
      const payload = JSON.parse(answer.body) as { error: { code: string } };
      assert.equal(payload.error.code, "invalid-layer-name");
    });

    void it("refuses a publish inside another account's namespace with 403", async () => {
      const answer = await probe({
        port,
        path: alicePath("my-layer"),
        method: "PUT",
        headers: { "x-access-code": surface.bobCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/my-layer`) }),
      });
      assert.equal(answer.status, 403);
      const payload = JSON.parse(answer.body) as { error: { code: string; message: string } };
      assert.equal(payload.error.code, "forbidden");
      assert.ok(payload.error.message.includes("not your namespace"));
    });

    void it("publishes a fresh formalism for the first account with 201", async () => {
      const answer = await probe({
        port,
        path: alicePath("my-layer"),
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/my-layer`) }),
      });
      assert.equal(answer.status, 201);
      const payload = JSON.parse(answer.body) as {
        schema_version: number;
        name: string;
        owner_subject: string;
        status: string;
        source: string;
        updated_at: string;
      };
      assert.equal(payload.schema_version, 2);
      assert.equal(payload.name, `@${surface.aliceNamespace}/my-layer`);
      assert.equal(payload.owner_subject, surface.aliceSubject);
      assert.equal(payload.status, "draft");
      assert.equal(payload.source, layerSource(`@${surface.aliceNamespace}/my-layer`));
      assert.match(payload.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    });

    void it("answers the owner's replacement with 200 and a moved updated_at", async () => {
      const first = await probe({
        port,
        path: alicePath("replace-me"),
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/replace-me`) }),
      });
      assert.equal(first.status, 201);
      const second = await probe({
        port,
        path: alicePath("replace-me"),
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/replace-me`) }),
      });
      assert.equal(second.status, 200);
      const firstPayload = JSON.parse(first.body) as { updated_at: string };
      const secondPayload = JSON.parse(second.body) as { updated_at: string; status: string };
      assert.ok(secondPayload.updated_at >= firstPayload.updated_at);
      assert.equal(secondPayload.status, "draft");
    });

    void it("refuses a source that does not write exactly the named formalism with 400", async () => {
      const answer = await probe({
        port,
        path: alicePath("other-name"),
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/not-other-name`) }),
      });
      assert.equal(answer.status, 400);
      const payload = JSON.parse(answer.body) as { error: { code: string } };
      assert.equal(payload.error.code, "invalid-layer-source");
    });

    void it("refuses an unparseable source with 422 and the kernel diagnostics on the wire", async () => {
      const answer = await probe({
        port,
        path: alicePath("broken-layer"),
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

    void it("refuses a bare-claiming source with 422 and the namespace-refused verdict (ADR-0106)", async () => {
      const answer = await probe({
        port,
        path: alicePath("bare-claim"),
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("bare-claim") }),
      });
      assert.equal(answer.status, 422);
      const payload = JSON.parse(answer.body) as {
        error: { code: string };
        verdicts: { code: string; layer?: string; owner?: string }[];
      };
      assert.equal(payload.error.code, "staging-refused");
      assert.deepEqual(payload.verdicts, [
        { code: "namespace-refused", layer: "bare-claim", owner: surface.aliceNamespace },
      ]);
    });

    void it("answers a bare-name publish with the router's 405: the kernel's space is not writable", async () => {
      const answer = await probe({
        port,
        path: "/api/layers/alpha",
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource("alpha") }),
      });
      assert.equal(answer.status, 405);
      assert.equal(answer.allow, "GET, HEAD");
    });
  });

  void describe("POST /api/editor-sessions/gesture", () => {
    void it("answers the anonymous caller with the checker's typed 401", async () => {
      const answer = await probe({
        port,
        path: "/api/editor-sessions/gesture",
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/draft-one`), base_version: 0 }),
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
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/draft-one`), base_version: 0 }),
      });
      assert.equal(answer.status, 200);
      const payload = JSON.parse(answer.body) as {
        schema_version: number;
        subject: string;
        version: number;
        additions: { name: string }[];
      };
      assert.equal(payload.schema_version, 2);
      assert.equal(payload.subject, surface.aliceSubject);
      assert.equal(payload.version, 1);
      assert.deepEqual(payload.additions.map((addition) => addition.name), [`@${surface.aliceNamespace}/draft-one`]);
    });

    void it("answers a stale base_version with 409 and the current snapshot", async () => {
      const answer = await probe({
        port,
        path: "/api/editor-sessions/gesture",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/draft-two`), base_version: 0 }),
      });
      assert.equal(answer.status, 409);
      const payload = JSON.parse(answer.body) as {
        error: { code: string };
        session: { version: number; additions: { name: string }[] };
      };
      assert.equal(payload.error.code, "session-version-conflict");
      assert.equal(payload.session.version, 1);
      assert.deepEqual(payload.session.additions.map((addition) => addition.name), [`@${surface.aliceNamespace}/draft-one`]);
    });

    void it("refuses a bare-claiming gesture with 422 and the namespace-refused verdict", async () => {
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
        verdicts: { code: string; layer?: string; owner?: string }[];
      };
      assert.equal(payload.error.code, "staging-refused");
      assert.deepEqual(payload.verdicts, [
        { code: "namespace-refused", layer: "beta", owner: surface.aliceNamespace },
      ]);
    });

    void it("keeps the second account's session independent of the first", async () => {
      const answer = await probe({
        port,
        path: "/api/editor-sessions/gesture",
        method: "POST",
        headers: { "x-access-code": surface.bobCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.bobNamespace}/bob-draft`), base_version: 0 }),
      });
      assert.equal(answer.status, 200);
      const payload = JSON.parse(answer.body) as { subject: string; version: number };
      assert.equal(payload.subject, surface.bobSubject);
      assert.equal(payload.version, 1);
    });
  });
});
