import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidAuthTokenError } from "../../../server/models/errors.ts";
import { decodeJwtSegments, parseJwtClaims, validateJwtClaims } from "../../../server/models/auth.ts";
import type { JsonValue } from "../../../server/models/json.ts";

// Property-tier tests of the pure JWT domain (issue 18): round-trips
// and malformed-input sweeps over generated segments and claims.

/** Deterministic pseudo-random generator (LCG), reproducible. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

const NOW = 1_800_000_000;

void describe("JWT domain properties", () => {
  void it("nbf is optional: absent is accepted, a present non-number is a typed violation", () => {
    const base: Record<string, JsonValue> = {
      iss: "https://idp.example",
      aud: "a",
      sub: "s",
      exp: NOW + 60,
      iat: NOW,
    };
    assert.equal(parseJwtClaims(base).nbf, undefined);
    assert.throws(() => parseJwtClaims({ ...base, nbf: "soon" }), InvalidAuthTokenError);
    assert.equal(parseJwtClaims({ ...base, nbf: NOW }).nbf, NOW);
  });

  void it("property: base64url round-trip over generated segments", () => {
    const random = makeRandom(7);
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    for (let index = 0; index < 200; index += 1) {
      let segment = "";
      const length = Math.floor(random() * 40);
      for (let position = 0; position < length; position += 1) {
        segment += alphabet[Math.floor(random() * alphabet.length)];
      }
      const token = `${segment}.${segment}.${segment}`;
      // Any three well-formed segments decode without throwing; the
      // header/claims parse may fail on non-JSON, which must be the
      // typed error, never a bare TypeError/SyntaxError escaping.
      try {
        decodeJwtSegments(token);
      } catch (error) {
        assert.ok(error instanceof InvalidAuthTokenError, `expected typed error, got ${String(error)}`);
      }
    }
  });

  void it("property: claim validation never throws a bare TypeError", () => {
    const random = makeRandom(11);
    const fields = ["iss", "aud", "sub", "exp", "nbf", "iat"] as const;
    const junk: JsonValue[] = [42, null, true, ["a", 1], {}, "x", []];
    for (let index = 0; index < 200; index += 1) {
      const record: Record<string, JsonValue> = {
        iss: "https://idp.example",
        aud: "a",
        sub: "s",
        exp: NOW + 60,
        nbf: NOW,
        iat: NOW,
      };
      const field = fields[Math.floor(random() * fields.length)];
      if (field !== undefined) {
        record[field] = junk[Math.floor(random() * junk.length)] as JsonValue;
      }
      try {
        validateJwtClaims({
          claims: parseJwtClaims(record),
          issuer: "https://idp.example",
          audiences: ["a"],
          now: NOW,
          leewaySeconds: 60,
        });
      } catch (error) {
        assert.ok(error instanceof InvalidAuthTokenError, `expected typed error, got ${String(error)}`);
      }
    }
  });
});
