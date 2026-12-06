import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { InvalidConfigError } from "../../server/models/errors.ts";
import { DEFAULT_POSTGRES_PORT, parseDatabaseUrl } from "../../server/models/database.ts";

// Anchor tests of the DATABASE_URL boundary (issue 06): schemes, port
// default, the closed sslmode set, rejected shapes, and a property
// that generated well-formed URLs round-trip through the parser.

// Deterministic pseudo-random generator (LCG), so the property is reproducible.
const LCG_MULTIPLIER = 1103515245;
const LCG_INCREMENT = 12345;
const LCG_MODULUS = 2147483648;
const PROPERTY_ITERATIONS = 100;

/** Deterministic pseudo-random generator (LCG) seeded with the given value. */
function makeRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * LCG_MULTIPLIER + LCG_INCREMENT) % LCG_MODULUS;
    return state / LCG_MODULUS;
  };
}

const SEGMENT_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

function randomSegment(random: () => number): string {
  const length = 1 + Math.floor(random() * 10);
  let segment = "";
  for (let index = 0; index < length; index += 1) {
    segment += SEGMENT_ALPHABET[Math.floor(random() * SEGMENT_ALPHABET.length)];
  }
  return segment;
}

void describe("DATABASE_URL boundary", () => {
  void it("accepts both PostgreSQL schemes and applies the default port", () => {
    for (const scheme of ["postgresql", "postgres"]) {
      const parsed = parseDatabaseUrl(`${scheme}://user:pw@dbhost/mydb`);
      assert.equal(parsed.host, "dbhost");
      assert.equal(parsed.port, DEFAULT_POSTGRES_PORT);
      assert.equal(parsed.database, "mydb");
      assert.equal(parsed.user, "user");
      assert.equal(parsed.password, "pw");
      assert.equal(parsed.sslMode, "disable");
    }
  });

  void it("parses an explicit port and sslmode=require", () => {
    const parsed = parseDatabaseUrl("postgresql://u:p@h:6543/d?sslmode=require");
    assert.equal(parsed.port, 6543);
    assert.equal(parsed.sslMode, "require");
  });

  void it("decodes percent-encoded credentials and database name", () => {
    const parsed = parseDatabaseUrl("postgresql://us%40er:p%2Fss@host/my%20db");
    assert.equal(parsed.user, "us@er");
    assert.equal(parsed.password, "p/ss");
    assert.equal(parsed.database, "my db");
  });

  void it("rejects malformed shapes with a typed InvalidConfigError", () => {
    for (const bad of [
      "not a url",
      "http://user:pw@host/db",
      "postgresql://host/db", // no user
      "postgresql://:pw@host/db", // empty user
      "postgresql://user:pw@/db", // empty host
      "postgresql://user:pw@host/", // empty database
      "postgresql://user:pw@host/db?sslmode=prefer", // outside the closed set
      "postgresql://user:pw@host/db?application_name=x", // unknown parameter
    ]) {
      assert.throws(() => parseDatabaseUrl(bad), InvalidConfigError, bad);
    }
  });

  void it("property: generated well-formed URLs round-trip through the parser", () => {
    const random = makeRandom(7);
    for (let index = 0; index < PROPERTY_ITERATIONS; index += 1) {
      const host = randomSegment(random);
      const database = randomSegment(random);
      const user = randomSegment(random);
      const password = randomSegment(random);
      const port = 1 + Math.floor(random() * 65535);
      const url = `postgresql://${user}:${password}@${host}:${port}/${database}`;
      const parsed = parseDatabaseUrl(url);
      assert.equal(parsed.url, url);
      assert.equal(parsed.host, host);
      assert.equal(parsed.port, port);
      assert.equal(parsed.database, database);
      assert.equal(parsed.user, user);
      assert.equal(parsed.password, password);
    }
  });
});

void describe("DATABASE_URL credential hygiene", () => {
  void it("never embeds the raw URL (user:password) in a parse error", () => {
    const secretUrl = "postgresql://user:supersecret@dbhost:5433/db?sslmode=banana";
    try {
      parseDatabaseUrl(secretUrl);
      assert.fail("expected InvalidConfigError");
    } catch (error) {
      assert.ok(error instanceof InvalidConfigError);
      assert.ok(!error.message.includes("supersecret"), `password leaked into the error: ${error.message}`);
      assert.ok(!error.message.includes("user:supersecret"), `credentials leaked into the error: ${error.message}`);
    }
  });
});
