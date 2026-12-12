import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidAuthTokenError } from "../../../server/models/errors.ts";
import { decodeJwtSegments, validateJwtClaims, JWT_LEEWAY_SECONDS } from "../../../server/models/auth.ts";
import { createJwksClient } from "../../../server/infrastructure/auth/jwks.ts";
import { verifyRs256Jwt } from "../../../server/infrastructure/auth/jwt.ts";
import { startFakeIdp } from "../fakeIdp.ts";

// Anchor tests of the RS256 JWT verification (issue 18): valid token,
// and every rejection rule - bad signature, wrong issuer, wrong
// audience, expired, not-yet-valid, unknown kid, malformed segments -
// each pinned with an assertion that fails on regression.

const NOW = 1_800_000_000;

async function withIdp(run: (idp: Awaited<ReturnType<typeof startFakeIdp>>) => Promise<void>): Promise<void> {
  const idp = await startFakeIdp();
  try {
    await run(idp);
  } finally {
    await idp.close();
  }
}

/** Builds the claims of a fresh valid token. */
function validClaims(idp: Awaited<ReturnType<typeof startFakeIdp>>): Record<string, import("../../../server/models/json.ts").JsonValue> {
  return {
    iss: idp.issuer,
    aud: idp.clientId,
    sub: "user-42",
    iat: NOW - 10,
    nbf: NOW - 10,
    exp: NOW + 3600,
  };
}

void describe("RS256 JWT verification", () => {
  void it("verifies a valid token against the JWKS and returns its claims", async () => {
    await withIdp(async (idp) => {
      const jwks = createJwksClient({ issuer: idp.issuer });
      const token = idp.issueIdToken(validClaims(idp));
      const claims = await verifyRs256Jwt({
        token,
        jwks,
        issuer: idp.issuer,
        audiences: [idp.clientId],
        now: NOW,
      });
      assert.equal(claims.sub, "user-42");
    });
  });

  void it("re-fetches the JWKS once on an unknown kid (key rotation)", async () => {
    await withIdp(async (idp) => {
      const jwks = createJwksClient({ issuer: idp.issuer });
      // Prime the key-set cache with the current key.
      const before = await verifyRs256Jwt({
        token: idp.issueIdToken(validClaims(idp)),
        jwks,
        issuer: idp.issuer,
        audiences: [idp.clientId],
        now: NOW,
      });
      assert.equal(before.sub, "user-42");
      // The IdP rotates its signing key; the next token carries the new kid.
      idp.rotateSigningKey();
      const rotated = await verifyRs256Jwt({
        token: idp.issueIdToken(validClaims(idp)),
        jwks,
        issuer: idp.issuer,
        audiences: [idp.clientId],
        now: NOW,
      });
      assert.equal(rotated.sub, "user-42");
    });
  });

  void it("rejects a kid that exists on no served key even after re-fetch", async () => {
    await withIdp(async (idp) => {
      const jwks = createJwksClient({ issuer: idp.issuer });
      const token = idp.issueIdToken(validClaims(idp));
      const parts = token.split(".");
      const headerPart = parts[0];
      const claimsPart = parts[1];
      const signaturePart = parts[2];
      assert.ok(headerPart !== undefined && claimsPart !== undefined && signaturePart !== undefined);
      const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8")) as { kid: string };
      header.kid = "no-such-key";
      const unknown = `${Buffer.from(JSON.stringify(header)).toString("base64url")}.${claimsPart}.${signaturePart}`;
      await assert.rejects(
        verifyRs256Jwt({ token: unknown, jwks, issuer: idp.issuer, audiences: [idp.clientId], now: NOW }),
        (error: unknown) => error instanceof InvalidAuthTokenError && error.violation.includes("no JWKS key"),
      );
    });
  });

  void it("rejects a token signed by another key", async () => {
    await withIdp(async (idp) => {
      const other = await startFakeIdp();
      try {
        const jwks = createJwksClient({ issuer: idp.issuer });
        const forged = other.issueIdToken(validClaims(idp));
        await assert.rejects(
          verifyRs256Jwt({ token: forged, jwks, issuer: idp.issuer, audiences: [idp.clientId], now: NOW }),
          (error: unknown) => error instanceof InvalidAuthTokenError && error.violation.includes("signature verification failed"),
        );
      } finally {
        await other.close();
      }
    });
  });

  void it("rejects each claim violation with the rule named", async () => {
    await withIdp(async (idp) => {
      const jwks = createJwksClient({ issuer: idp.issuer });
      const cases: [string, Record<string, import("../../../server/models/json.ts").JsonValue>, RegExp][] = [
        ["issuer", { ...validClaims(idp), iss: "https://evil.example" }, /issuer mismatch/],
        ["audience", { ...validClaims(idp), aud: "someone-else" }, /audience/],
        ["expired", { ...validClaims(idp), exp: NOW - 3600 }, /expired/],
        ["not yet valid", { ...validClaims(idp), nbf: NOW + 3600 }, /not yet valid/],
      ];
      for (const [label, claims, pattern] of cases) {
        const token = idp.issueIdToken(claims);
        await assert.rejects(
          verifyRs256Jwt({ token, jwks, issuer: idp.issuer, audiences: [idp.clientId], now: NOW }),
          (error: unknown) => error instanceof InvalidAuthTokenError && pattern.test(error.violation),
          `expected rejection for ${label}`,
        );
      }
    });
  });

  void it("accepts a token with no nbf claim (OIDC Core: nbf is optional; Zitadel omits it)", async () => {
    await withIdp(async (idp) => {
      const jwks = createJwksClient({ issuer: idp.issuer });
      const { nbf: _omitted, ...withoutNbf } = validClaims(idp);
      const token = idp.issueIdToken(withoutNbf);
      const claims = await verifyRs256Jwt({
        token,
        jwks,
        issuer: idp.issuer,
        audiences: [idp.clientId],
        now: NOW,
      });
      assert.equal(claims.sub, "user-42");
      assert.equal(claims.nbf, undefined);
    });
  });

  void it("accepts exp within the leeway and rejects beyond it", async () => {
    await withIdp(async (idp) => {
      const jwks = createJwksClient({ issuer: idp.issuer });
      const withinLeeway = idp.issueIdToken({ ...validClaims(idp), exp: NOW - JWT_LEEWAY_SECONDS + 5 });
      await verifyRs256Jwt({ token: withinLeeway, jwks, issuer: idp.issuer, audiences: [idp.clientId], now: NOW });
      const beyond = idp.issueIdToken({ ...validClaims(idp), exp: NOW - JWT_LEEWAY_SECONDS - 5 });
      await assert.rejects(
        verifyRs256Jwt({ token: beyond, jwks, issuer: idp.issuer, audiences: [idp.clientId], now: NOW }),
        /expired/,
      );
    });
  });

  void it("rejects malformed segments and a non-RS256 alg", async () => {
    await withIdp(async (idp) => {
      const jwks = createJwksClient({ issuer: idp.issuer });
      assert.throws(() => decodeJwtSegments("not-a-jwt"), InvalidAuthTokenError);
      assert.throws(() => decodeJwtSegments("a.b"), InvalidAuthTokenError);
      const header = Buffer.from(JSON.stringify({ alg: "HS256", kid: "test-key-1" })).toString("base64url");
      const claims = Buffer.from(JSON.stringify(validClaims(idp))).toString("base64url");
      const token = `${header}.${claims}.AAAA`;
      await assert.rejects(
        verifyRs256Jwt({ token, jwks, issuer: idp.issuer, audiences: [idp.clientId], now: NOW }),
        /unsupported alg/,
      );
    });
  });
});

void describe("claim validation (pure)", () => {
  void it("accepts a single-string aud and a list aud containing an accepted audience", () => {
    const base = { sub: "s", iat: NOW, nbf: NOW, exp: NOW + 60, iss: "https://idp.example", aud: "a" };
    assert.equal(validateJwtClaims({ claims: base as never, issuer: "https://idp.example", audiences: ["a"], now: NOW, leewaySeconds: 60 }).sub, "s");
    const list = { ...base, aud: ["x", "a"] };
    assert.equal(validateJwtClaims({ claims: list as never, issuer: "https://idp.example", audiences: ["a", "b"], now: NOW, leewaySeconds: 60 }).sub, "s");
  });
});
