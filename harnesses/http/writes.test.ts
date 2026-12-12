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
        visibility: string;
        source: string;
        updated_at: string;
      };
      assert.equal(payload.schema_version, 3);
      assert.equal(payload.name, `@${surface.aliceNamespace}/my-layer`);
      assert.equal(payload.owner_subject, surface.aliceSubject);
      assert.equal(payload.status, "draft");
      // A fresh claim is born private (issue 31, ADR-0107 draft).
      assert.equal(payload.visibility, "private");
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

  void describe("the visibility act and the cross-user reads (issue 31)", () => {
    void it("answers the anonymous caller of every new route with the checker's typed 401", async () => {
      for (const [path, method] of [
        [alicePath("my-layer"), "GET"],
        [alicePath("my-layer") + "/visibility", "POST"],
        ["/api/shared-layers", "GET"],
      ] as const) {
        const answer = await probe({ port, path, method });
        assert.equal(answer.status, 401);
        const payload = JSON.parse(answer.body) as { error: { code: string } };
        assert.equal(payload.error.code, "unauthorized");
      }
    });

    void it("moves the owner's formalism to public and back to private", async () => {
      const published = await probe({
        port,
        path: alicePath("my-layer") + "/visibility",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ visibility: "public" }),
      });
      assert.equal(published.status, 200);
      const publishedPayload = JSON.parse(published.body) as { visibility: string; status: string };
      assert.equal(publishedPayload.visibility, "public");
      assert.equal(publishedPayload.status, "draft");
      const withdrawn = await probe({
        port,
        path: alicePath("my-layer") + "/visibility",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ visibility: "private" }),
      });
      assert.equal(withdrawn.status, 200);
      assert.equal((JSON.parse(withdrawn.body) as { visibility: string }).visibility, "private");
    });

    void it("serves another account's public formalism without its owner subject", async () => {
      const publish = await probe({
        port,
        path: alicePath("shared-layer"),
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/shared-layer`) }),
      });
      assert.equal(publish.status, 201);
      const moved = await probe({
        port,
        path: alicePath("shared-layer") + "/visibility",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ visibility: "public" }),
      });
      assert.equal(moved.status, 200);
      const answer = await probe({
        port,
        path: alicePath("shared-layer"),
        headers: { "x-access-code": surface.bobCode },
      });
      assert.equal(answer.status, 200);
      const payload = JSON.parse(answer.body) as Record<string, unknown>;
      assert.equal(payload.name, `@${surface.aliceNamespace}/shared-layer`);
      assert.equal(payload.visibility, "public");
      assert.equal(payload.status, "draft");
      // The cross-user read never carries the owner subject: a code
      // account's subject embeds its code hash and stays private.
      assert.equal("owner_subject" in payload, false);
    });

    void it("hides another account's private formalism with a 404 that leaks no existence", async () => {
      const answer = await probe({
        port,
        path: alicePath("my-layer"),
        headers: { "x-access-code": surface.bobCode },
      });
      assert.equal(answer.status, 404);
      const payload = JSON.parse(answer.body) as { error: { code: string } };
      assert.equal(payload.error.code, "not-found");
    });

    void it("refuses the visibility act outside the caller's own namespace with 403", async () => {
      const answer = await probe({
        port,
        path: alicePath("my-layer") + "/visibility",
        method: "POST",
        headers: { "x-access-code": surface.bobCode, "content-type": "application/json" },
        body: JSON.stringify({ visibility: "public" }),
      });
      assert.equal(answer.status, 403);
      const payload = JSON.parse(answer.body) as { error: { code: string; message: string } };
      assert.equal(payload.error.code, "forbidden");
      assert.ok(payload.error.message.includes("not your namespace"));
    });

    void it("answers the visibility act on an unclaimed name with 404", async () => {
      const answer = await probe({
        port,
        path: alicePath("never-published") + "/visibility",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ visibility: "public" }),
      });
      assert.equal(answer.status, 404);
      const payload = JSON.parse(answer.body) as { error: { code: string } };
      assert.equal(payload.error.code, "not-found");
    });

    void it("refuses a malformed visibility body with 400 invalid-visibility", async () => {
      const answer = await probe({
        port,
        path: alicePath("my-layer") + "/visibility",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ visibility: "friends-only" }),
      });
      assert.equal(answer.status, 400);
      const payload = JSON.parse(answer.body) as { error: { code: string } };
      assert.equal(payload.error.code, "invalid-visibility");
    });

    void it("refuses a name segment the .ld grammar cannot write on the new routes with 400", async () => {
      for (const [path, method, body] of [
        [alicePath("1abc"), "GET", undefined],
        [alicePath("1abc") + "/visibility", "POST", JSON.stringify({ visibility: "public" })],
      ] as const) {
        const answer = await probe({
          port,
          path,
          method,
          headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
          ...(body === undefined ? {} : { body }),
        });
        assert.equal(answer.status, 400);
        const payload = JSON.parse(answer.body) as { error: { code: string } };
        assert.equal(payload.error.code, "invalid-layer-name");
      }
    });

    void it("lists the shared store page-wise: the owner sees all their formalisms, a stranger only the public ones", async () => {
      const asOwner = await probe({
        port,
        path: "/api/shared-layers",
        headers: { "x-access-code": surface.aliceCode },
      });
      assert.equal(asOwner.status, 200);
      const ownerPayload = JSON.parse(asOwner.body) as {
        layers: { name: string; visibility: string; owner_subject?: unknown }[];
        total: number;
        limit: number;
        offset: number;
      };
      const ownerNames = ownerPayload.layers.map((layer) => layer.name);
      assert.ok(ownerNames.includes(`@${surface.aliceNamespace}/my-layer`));
      assert.ok(ownerNames.includes(`@${surface.aliceNamespace}/shared-layer`));
      for (const layer of ownerPayload.layers) {
        // The listing never carries the owner subject either.
        assert.equal("owner_subject" in layer, false);
      }
      const asStranger = await probe({
        port,
        path: "/api/shared-layers?limit=1&offset=0",
        headers: { "x-access-code": surface.bobCode },
      });
      assert.equal(asStranger.status, 200);
      const strangerPayload = JSON.parse(asStranger.body) as {
        layers: { name: string; visibility: string }[];
        total: number;
        limit: number;
        offset: number;
      };
      assert.equal(strangerPayload.limit, 1);
      assert.equal(strangerPayload.offset, 0);
      assert.equal(strangerPayload.layers.length, 1);
      assert.equal(strangerPayload.layers[0]?.name, `@${surface.aliceNamespace}/shared-layer`);
      assert.equal(strangerPayload.total, 1);
      // The private formalism of another account is absent from the
      // stranger's page, and the total counts the visible slice alone.
      const strangerAll = await probe({
        port,
        path: "/api/shared-layers",
        headers: { "x-access-code": surface.bobCode },
      });
      const strangerAllPayload = JSON.parse(strangerAll.body) as { layers: { name: string }[]; total: number };
      assert.equal(strangerAllPayload.total, 1);
      assert.deepEqual(strangerAllPayload.layers.map((layer) => layer.name), [`@${surface.aliceNamespace}/shared-layer`]);
    });

    void it("refuses a malformed pagination with 400 invalid-pagination on the shared listing", async () => {
      const answer = await probe({
        port,
        path: "/api/shared-layers?limit=not-a-number",
        headers: { "x-access-code": surface.aliceCode },
      });
      assert.equal(answer.status, 400);
      const payload = JSON.parse(answer.body) as { error: { code: string } };
      assert.equal(payload.error.code, "invalid-pagination");
    });
  });

  void describe("the freeze and fork doors (issue 36)", () => {
    /** Publishes one of the first account's formalisms over the wire. */
    const publishAlice = async (name: string, source: string): Promise<number> => {
      const answer = await probe({
        port,
        path: alicePath(name),
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source }),
      });
      return answer.status;
    };

    void it("answers the anonymous caller of both doors with the checker's typed 401", async () => {
      for (const [path, method] of [
        [alicePath("my-layer") + "/freeze", "POST"],
        [alicePath("my-layer") + "/fork", "POST"],
      ] as const) {
        const answer = await probe({ port, path, method });
        assert.equal(answer.status, 401);
        const payload = JSON.parse(answer.body) as { error: { code: string } };
        assert.equal(payload.error.code, "unauthorized");
      }
    });

    void it("refuses a name segment the grammar cannot write on both doors with 400", async () => {
      for (const path of [alicePath("1abc") + "/freeze", alicePath("1abc") + "/fork"]) {
        const answer = await probe({
          port,
          path,
          method: "POST",
          headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        });
        assert.equal(answer.status, 400);
        const payload = JSON.parse(answer.body) as { error: { code: string } };
        assert.equal(payload.error.code, "invalid-layer-name");
      }
    });

    void it("refuses both doors outside the caller's own namespace with 403", async () => {
      for (const path of [alicePath("my-layer") + "/freeze", alicePath("my-layer") + "/fork"]) {
        const answer = await probe({
          port,
          path,
          method: "POST",
          headers: { "x-access-code": surface.bobCode, "content-type": "application/json" },
        });
        assert.equal(answer.status, 403);
        const payload = JSON.parse(answer.body) as { error: { code: string } };
        assert.equal(payload.error.code, "forbidden");
      }
    });

    void it("answers both doors on an unclaimed name with 404", async () => {
      for (const path of [alicePath("never-published") + "/freeze", alicePath("never-published") + "/fork"]) {
        const answer = await probe({
          port,
          path,
          method: "POST",
          headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        });
        assert.equal(answer.status, 404);
        const payload = JSON.parse(answer.body) as { error: { code: string } };
        assert.equal(payload.error.code, "not-found");
      }
    });

    void it("stamps 1.0.0 on the first freeze and makes the record read-only", async () => {
      assert.equal(await publishAlice("frozen-me", layerSource(`@${surface.aliceNamespace}/frozen-me`)), 201);
      const frozen = await probe({
        port,
        path: alicePath("frozen-me") + "/freeze",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
      });
      assert.equal(frozen.status, 200);
      const payload = JSON.parse(frozen.body) as {
        schema_version: number;
        name: string;
        semver: string;
        status: string;
        source: string;
        frozen_at: string;
        dump_fingerprint: string;
      };
      assert.equal(payload.schema_version, 1);
      assert.equal(payload.name, `@${surface.aliceNamespace}/frozen-me`);
      assert.equal(payload.semver, "1.0.0");
      assert.equal(payload.status, "frozen");
      assert.ok(payload.source.includes("frozen-me"));
      assert.match(payload.frozen_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      assert.ok(typeof payload.dump_fingerprint === "string" && payload.dump_fingerprint.length > 0);
      // The frozen record is read-only: the publish and gesture doors
      // answer the protocol's frozen verdict, never a bare status.
      const republish = await probe({
        port,
        path: alicePath("frozen-me"),
        method: "PUT",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/frozen-me`) }),
      });
      assert.equal(republish.status, 422);
      const refused = JSON.parse(republish.body) as { error: { code: string }; verdicts: { code: string }[] };
      assert.equal(refused.error.code, "staging-refused");
      assert.deepEqual(refused.verdicts.map((verdict) => verdict.code), ["formalism-frozen"]);
      const gesture = await probe({
        port,
        path: "/api/editor-sessions/gesture",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
        body: JSON.stringify({ source: layerSource(`@${surface.aliceNamespace}/frozen-me`), base_version: 0 }),
      });
      assert.equal(gesture.status, 422);
      const gestureRefused = JSON.parse(gesture.body) as { verdicts: { code: string }[] };
      assert.deepEqual(gestureRefused.verdicts.map((verdict) => verdict.code), ["formalism-frozen"]);
    });

    void it("refuses the double freeze with 422 and the protocol's frozen verdict", async () => {
      const answer = await probe({
        port,
        path: alicePath("frozen-me") + "/freeze",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
      });
      assert.equal(answer.status, 422);
      const payload = JSON.parse(answer.body) as {
        error: { code: string };
        verdicts: { code: string; layer?: string }[];
      };
      assert.equal(payload.error.code, "staging-refused");
      assert.deepEqual(payload.verdicts, [
        { code: "formalism-frozen", layer: `@${surface.aliceNamespace}/frozen-me` },
      ]);
    });

    void it("refuses a divergent pin at the freeze with 422 - the verdicts travel, nothing is stamped", async () => {
      const conflicted = [
        `layer @${surface.aliceNamespace}/conflicted refines @shared@1 then @shared@2`,
        "  specification",
        "    conflicted",
        "      abstract answer",
        "",
      ].join("\n");
      assert.equal(await publishAlice("conflicted", conflicted), 201);
      const answer = await probe({
        port,
        path: alicePath("conflicted") + "/freeze",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
      });
      assert.equal(answer.status, 422);
      const payload = JSON.parse(answer.body) as {
        error: { code: string };
        verdicts: { code: string; formalism?: string; majors?: number[] }[];
      };
      assert.equal(payload.error.code, "staging-refused");
      assert.deepEqual(payload.verdicts.map((verdict) => verdict.code), ["version-conflict"]);
      assert.equal(payload.verdicts[0]?.formalism, "shared");
      assert.deepEqual(payload.verdicts[0]?.majors, [1, 2]);
    });

    void it("refuses the fork of a draft with 409 formalism-not-frozen", async () => {
      assert.equal(await publishAlice("draft-only", layerSource(`@${surface.aliceNamespace}/draft-only`)), 201);
      const answer = await probe({
        port,
        path: alicePath("draft-only") + "/fork",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
      });
      assert.equal(answer.status, 409);
      const payload = JSON.parse(answer.body) as { error: { code: string } };
      assert.equal(payload.error.code, "formalism-not-frozen");
    });

    void it("reopens the frozen record through the fork and stamps the superior version on the next freeze", async () => {
      assert.equal(await publishAlice("fork-target", layerSource(`@${surface.aliceNamespace}/fork-target`)), 201);
      assert.equal(
        (
          await probe({
            port,
            path: alicePath("fork-target") + "/freeze",
            method: "POST",
            headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
          })
        ).status,
        200,
      );
      const forked = await probe({
        port,
        path: alicePath("fork-target") + "/fork",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
      });
      assert.equal(forked.status, 200);
      const forkedPayload = JSON.parse(forked.body) as { status: string; source: string };
      // The fork carries the source forward and moves the status back.
      assert.equal(forkedPayload.status, "draft");
      assert.ok(forkedPayload.source.includes("fork-target"));
      // The owner adds one member - a pure addition, the classifier's MINOR.
      const edited = layerSource(`@${surface.aliceNamespace}/fork-target`) + "      abstract bonus\n";
      assert.equal(await publishAlice("fork-target", edited), 200);
      const reFrozen = await probe({
        port,
        path: alicePath("fork-target") + "/freeze",
        method: "POST",
        headers: { "x-access-code": surface.aliceCode, "content-type": "application/json" },
      });
      assert.equal(reFrozen.status, 200);
      const payload = JSON.parse(reFrozen.body) as { semver: string; status: string };
      assert.equal(payload.semver, "1.1.0");
      assert.equal(payload.status, "frozen");
    });
  });
});
