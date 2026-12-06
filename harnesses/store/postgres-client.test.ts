import assert from "node:assert/strict";
import { createServer } from "node:net";
import type { Socket } from "node:net";
import { after, describe, it } from "node:test";
import { PostgresError, StoreUnavailableError } from "../../server/models/errors.ts";
import { parseDatabaseUrl } from "../../server/models/database.ts";
import { connectPostgres } from "../../server/infrastructure/store/postgresClient.ts";
import {
  md5PasswordResponse,
  scramClientProof,
  scramServerSignature,
  scramSaltedPassword,
} from "../../server/infrastructure/store/postgresAuth.ts";

// Harness of the wire-protocol client (issue 06), at two levels: pure
// vectors for the password auth computations, and an in-process fake
// PostgreSQL server that speaks enough of the protocol to exercise
// startup, the extended query protocol (parameter encoding) and
// ErrorResponse handling end to end - no database needed.

/** Builds one typed server-to-client message. */
function frame(type: string, payload: Buffer): Buffer {
  const message = Buffer.alloc(5 + payload.length);
  message.write(type, 0, "latin1");
  message.writeInt32BE(payload.length + 4, 1);
  payload.copy(message, 5);
  return message;
}

function int32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeInt32BE(value, 0);
  return buffer;
}

function cstring(value: string): Buffer {
  return Buffer.from(`${value}\0`, "utf8");
}

/** An ErrorResponse payload with severity/code/message fields. */
function errorResponse(code: string, message: string): Buffer {
  return Buffer.concat([Buffer.from("SERROR\0C", "utf8"), cstring(code), Buffer.from("M", "utf8"), cstring(message), Buffer.from([0])]);
}

/** The fields of one Bind message the fake server decodes. */
interface DecodedBind {
  readonly params: (Buffer | null)[];
}

/** Decodes the parameter values of a Bind payload. */
function decodeBind(payload: Buffer): DecodedBind {
  let offset = 0;
  const portalEnd = payload.indexOf(0, offset);
  offset = portalEnd + 1;
  const statementEnd = payload.indexOf(0, offset);
  offset = statementEnd + 1;
  const formatCount = payload.readInt16BE(offset);
  offset += 2 + 2 * formatCount;
  const paramCount = payload.readInt16BE(offset);
  offset += 2;
  const params: (Buffer | null)[] = [];
  for (let index = 0; index < paramCount; index += 1) {
    const length = payload.readInt32BE(offset);
    offset += 4;
    if (length === -1) {
      params.push(null);
    } else {
      params.push(payload.subarray(offset, offset + length));
      offset += length;
    }
  }
  return { params };
}

/** The password auth method the fake server demands after startup. */
type FakeAuthMethod = "ok" | "cleartext" | "md5" | "scram";

/** The behavior of the fake server for one connection. */
interface FakeServerBehavior {
  /** When set, the server answers this ErrorResponse right after startup. */
  readonly authError?: { readonly code: string; readonly message: string };
  /** The auth method to demand; "ok" answers AuthenticationOk directly. */
  readonly authMethod?: FakeAuthMethod;
  /** When the query text contains this marker, the server answers an ErrorResponse. */
  readonly failOn?: string;
  /** When set, the server refuses the SSLRequest (for sslmode=require tests). */
  readonly refuseTls?: boolean;
  /** The cleartext password the SCRAM exchange is computed with (the tests connect as user/pw). */
  readonly password?: string;
  /** When set, the SCRAM server-final carries a wrong signature (negative verification test). */
  readonly scramSignatureError?: boolean;
}

/** The fixed 4-byte salt the fake server sends for MD5 auth. */
const MD5_SALT = Buffer.from([0x01, 0x02, 0x03, 0x04]);
/** The fixed SCRAM salt (base64) and iteration count the fake server announces. */
const SCRAM_SALT_BASE64 = "c2FsdA==";
const SCRAM_ITERATIONS = 4096;
/** The suffix the fake server appends to the client nonce to build the combined nonce. */
const SERVER_NONCE_SUFFIX = "SERVERNONCE";
/** The SASL mechanism name the fake server offers for SCRAM. */
const SCRAM_MECHANISM = "SCRAM-SHA-256";

/** Sends AuthenticationOk + parameter status + backend key + ReadyForQuery. */
function finishAuth(socket: Socket): void {
  socket.write(frame("R", int32(0)));
  socket.write(frame("S", Buffer.concat([cstring("server_version"), cstring("17.0")])));
  socket.write(frame("K", Buffer.concat([int32(1), int32(2)])));
  socket.write(frame("Z", Buffer.from("I")));
}

/** Extracts one "key=value" attribute of a SCRAM message (same shape as the client parser). */
function scramAttributeValue(message: string, name: string): string {
  const prefix = `${name}=`;
  for (const part of message.split(",")) {
    if (part.startsWith(prefix)) {
      return part.slice(prefix.length);
    }
  }
  throw new Error(`missing SCRAM attribute ${name} in: ${message}`);
}

/**
 * Runs a fake PostgreSQL server on an ephemeral loopback port and the
 * given client routine against it. The server accepts one startup,
 * answers AuthenticationOk + ReadyForQuery, then answers the extended
 * query protocol: it echoes the Bind parameters as one text row.
 */
async function withFakePostgres(
  behavior: FakeServerBehavior,
  run: (options: { readonly port: number; readonly captured: { readonly passwordMessages: string[] } }) => Promise<void>,
): Promise<void> {
  const sockets: Socket[] = [];
  /** The PasswordMessage payloads the client sent, captured in arrival order. */
  const captured: { passwordMessages: string[] } = { passwordMessages: [] };
  const server = createServer((socket: Socket) => {
    sockets.push(socket);
    let buffer = Buffer.alloc(0);
    let started = false;
    let authState: FakeAuthMethod | "done" = "done";
    let scramStep = 0;
    let scramClientFirstBare = "";
    let scramServerFirst = "";
    let bind: DecodedBind = { params: [] };
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (!started) {
          // The first client message is untyped (startup or SSLRequest):
          // its int32 length counts itself and the whole message is length bytes.
          if (buffer.length < 4) return;
          const length = buffer.readInt32BE(0);
          if (buffer.length < length) return;
          const code = buffer.readInt32BE(4);
          buffer = buffer.subarray(length);
          started = true;
          if (code === 80877103) {
            // SSLRequest: answer "N" when the behavior refuses TLS.
            if (behavior.refuseTls === true) {
              socket.write(Buffer.from("N"));
              continue;
            }
          }
          if (behavior.authError !== undefined) {
            socket.write(frame("E", errorResponse(behavior.authError.code, behavior.authError.message)));
            socket.write(frame("Z", Buffer.from("I")));
            continue;
          }
          const method = behavior.authMethod ?? "ok";
          if (method === "ok") {
            authState = "done";
            finishAuth(socket);
          } else if (method === "cleartext") {
            socket.write(frame("R", int32(3)));
          } else if (method === "md5") {
            socket.write(frame("R", Buffer.concat([int32(5), MD5_SALT])));
          } else {
            socket.write(frame("R", Buffer.concat([int32(10), cstring(SCRAM_MECHANISM), Buffer.from([0])])));
          }
          authState = method;
          continue;
        }
        // Typed messages: 1 (type) + length bytes, payload at offset 5.
        if (buffer.length < 5) return;
        const length = buffer.readInt32BE(1);
        if (buffer.length < 1 + length) return;
        const message = buffer.subarray(0, 1 + length);
        buffer = buffer.subarray(1 + length);
        const type = String.fromCharCode(message[0] ?? 0);
        const payload = message.subarray(5);
        if (type === "p") {
          // PasswordMessage (cleartext/MD5) or SASL response (SCRAM).
          if (authState === "cleartext" || authState === "md5") {
            captured.passwordMessages.push(payload.toString("utf8", 0, payload.length - 1));
            authState = "done";
            finishAuth(socket);
          } else if (authState === "scram") {
            if (scramStep === 0) {
              // SASLInitialResponse: cstring mechanism + int32 length + client-first message.
              const mechanismEnd = payload.indexOf(0, 0);
              const initialLength = payload.readInt32BE(mechanismEnd + 1);
              const clientFirst = payload.toString("utf8", mechanismEnd + 5, mechanismEnd + 5 + initialLength);
              scramClientFirstBare = clientFirst.slice(3); // strip the "n,," gs2 header
              const serverNonce = `${scramAttributeValue(scramClientFirstBare, "r")}${SERVER_NONCE_SUFFIX}`;
              scramServerFirst = `r=${serverNonce},s=${SCRAM_SALT_BASE64},i=${SCRAM_ITERATIONS}`;
              scramStep = 1;
              socket.write(frame("R", Buffer.concat([int32(11), Buffer.from(scramServerFirst, "utf8")])));
            } else {
              // SASLResponse: client-final-without-proof + ",p=" + client proof.
              const text = payload.toString("utf8");
              const proofIndex = text.lastIndexOf(",p=");
              const clientFinalWithoutProof = text.slice(0, proofIndex);
              const saltedPassword = scramSaltedPassword({
                password: behavior.password ?? "pw",
                salt: Buffer.from(SCRAM_SALT_BASE64, "base64"),
                iterations: SCRAM_ITERATIONS,
              });
              const signature = scramServerSignature({
                saltedPassword,
                clientFirstBare: scramClientFirstBare,
                serverFirst: scramServerFirst,
                clientFinalWithoutProof,
              });
              // The negative behavior sends a wrong signature on purpose.
              const serverFinal = behavior.scramSignatureError === true ? "v=AAAA" : `v=${signature.toString("base64")}`;
              socket.write(frame("R", Buffer.concat([int32(12), Buffer.from(serverFinal, "utf8")])));
              authState = "done";
              finishAuth(socket);
            }
          }
          continue;
        }
        if (type === "P") {
          const queryEnd = payload.indexOf(0, 1);
          const text = payload.toString("utf8", 1, queryEnd);
          if (behavior.failOn !== undefined && text.includes(behavior.failOn)) {
            socket.write(frame("E", errorResponse("42601", `syntax error at or near "${behavior.failOn}"`)));
          } else {
            socket.write(frame("1", Buffer.alloc(0)));
          }
        } else if (type === "B") {
          bind = decodeBind(payload);
          socket.write(frame("2", Buffer.alloc(0)));
        } else if (type === "E") {
          const rowDescription = Buffer.concat([
            (() => {
              const buffer = Buffer.alloc(2);
              buffer.writeInt16BE(1, 0);
              return buffer;
            })(),
            cstring("echo"),
            int32(0),
            (() => {
              const buffer = Buffer.alloc(2);
              buffer.writeInt16BE(0, 0);
              return buffer;
            })(),
            int32(25),
            (() => {
              const buffer = Buffer.alloc(2);
              buffer.writeInt16BE(-1, 0);
              return buffer;
            })(),
            int32(-1),
            (() => {
              const buffer = Buffer.alloc(2);
              buffer.writeInt16BE(0, 0);
              return buffer;
            })(),
          ]);
          const echoed = bind.params.map((param) => (param === null ? "NULL" : param.toString("utf8"))).join("|");
          const value = Buffer.from(echoed, "utf8");
          const dataRow = Buffer.concat([
            (() => {
              const buffer = Buffer.alloc(2);
              buffer.writeInt16BE(1, 0);
              return buffer;
            })(),
            int32(value.length),
            value,
          ]);
          socket.write(frame("T", rowDescription));
          socket.write(frame("D", dataRow));
          socket.write(frame("C", cstring("SELECT 1")));
        } else if (type === "S") {
          socket.write(frame("Z", Buffer.from("I")));
        } else if (type === "X") {
          socket.end();
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  try {
    await run({ port, captured });
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

void describe("PostgreSQL wire client", () => {
  void it("computes the MD5 password response of a fixed vector", () => {
    const response = md5PasswordResponse({ password: "secret", user: "alice", salt: Buffer.from([1, 2, 3, 4]) });
    assert.equal(response, "md598a0412b9c31436fc53776e863350083");
  });

  void it("matches the RFC 7677 SCRAM-SHA-256 example exchange", () => {
    const saltedPassword = scramSaltedPassword({
      password: "pencil",
      salt: Buffer.from("W22ZaJ0SNY7soEsUEjb6gQ==", "base64"),
      iterations: 4096,
    });
    const parts = {
      saltedPassword,
      clientFirstBare: "n=user,r=rOprNGfwEbeRWgbNEkqO",
      serverFirst:
        "r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096",
      clientFinalWithoutProof: "c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0",
    };
    assert.equal(
      scramClientProof(parts).toString("base64"),
      "dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ=",
    );
    assert.equal(
      scramServerSignature(parts).toString("base64"),
      "6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=",
    );
  });

  void it("runs the extended query protocol against a fake server and echoes typed parameters", async () => {
    await withFakePostgres({}, async ({ port }) => {
      const client = await connectPostgres({
        databaseUrl: parseDatabaseUrl(`postgresql://user:pw@127.0.0.1:${port}/db`),
      });
      const result = await client.query({ text: "SELECT $1, $2, $3, $4", params: ["hello", 42, true, null] });
      assert.deepEqual(result.rows, [["hello|42|true|NULL"]]);
      assert.equal(result.commandTag, "SELECT 1");
      await client.end();
    });
  });

  void it("serializes concurrent queries on the one connection", async () => {
    await withFakePostgres({}, async ({ port }) => {
      const client = await connectPostgres({
        databaseUrl: parseDatabaseUrl(`postgresql://user:pw@127.0.0.1:${port}/db`),
      });
      const results = await Promise.all([
        client.query({ text: "SELECT $1", params: ["first"] }),
        client.query({ text: "SELECT $1", params: ["second"] }),
      ]);
      assert.deepEqual(results[0]?.rows, [["first"]]);
      assert.deepEqual(results[1]?.rows, [["second"]]);
      await client.end();
    });
  });

  void it("surfaces a server ErrorResponse as a typed PostgresError", async () => {
    await withFakePostgres({ failOn: "boom" }, async ({ port }) => {
      const client = await connectPostgres({
        databaseUrl: parseDatabaseUrl(`postgresql://user:pw@127.0.0.1:${port}/db`),
      });
      await assert.rejects(client.query({ text: "SELECT boom" }), (error: unknown) => {
        assert.ok(error instanceof PostgresError);
        assert.equal(error.code, "42601");
        assert.equal(error.severity, "ERROR");
        return true;
      });
      // The connection stays usable after a failed query.
      const result = await client.query({ text: "SELECT $1", params: ["alive"] });
      assert.deepEqual(result.rows, [["alive"]]);
      await client.end();
    });
  });

  void it("surfaces an authentication failure as a typed PostgresError", async () => {
    await withFakePostgres({ authError: { code: "28P01", message: "password authentication failed" } }, async ({ port }) => {
      await assert.rejects(
        connectPostgres({ databaseUrl: parseDatabaseUrl(`postgresql://user:pw@127.0.0.1:${port}/db`) }),
        (error: unknown) => {
          assert.ok(error instanceof PostgresError);
          assert.equal(error.code, "28P01");
          return true;
        },
      );
    });
  });

  void it("authenticates with a cleartext password when the server demands it", async () => {
    await withFakePostgres({ authMethod: "cleartext" }, async ({ port, captured }) => {
      const client = await connectPostgres({
        databaseUrl: parseDatabaseUrl(`postgresql://user:pw@127.0.0.1:${port}/db`),
      });
      const result = await client.query({ text: "SELECT $1", params: ["ok"] });
      assert.deepEqual(result.rows, [["ok"]]);
      assert.deepEqual(captured.passwordMessages, ["pw"]);
      await client.end();
    });
  });

  void it("authenticates with MD5 when the server sends a salt, hashing with that exact salt", async () => {
    await withFakePostgres({ authMethod: "md5" }, async ({ port, captured }) => {
      const client = await connectPostgres({
        databaseUrl: parseDatabaseUrl(`postgresql://user:pw@127.0.0.1:${port}/db`),
      });
      const result = await client.query({ text: "SELECT $1", params: ["ok"] });
      assert.deepEqual(result.rows, [["ok"]]);
      assert.deepEqual(captured.passwordMessages, [md5PasswordResponse({ password: "pw", user: "user", salt: MD5_SALT })]);
      await client.end();
    });
  });

  void it("completes a full SCRAM-SHA-256 exchange when the server demands it", async () => {
    await withFakePostgres({ authMethod: "scram" }, async ({ port }) => {
      const client = await connectPostgres({
        databaseUrl: parseDatabaseUrl(`postgresql://user:pw@127.0.0.1:${port}/db`),
      });
      const result = await client.query({ text: "SELECT $1", params: ["ok"] });
      assert.deepEqual(result.rows, [["ok"]]);
      await client.end();
    });
  });

  void it("aborts when the SCRAM server signature does not verify", async () => {
    await withFakePostgres({ authMethod: "scram", scramSignatureError: true }, async ({ port }) => {
      await assert.rejects(
        connectPostgres({ databaseUrl: parseDatabaseUrl(`postgresql://user:pw@127.0.0.1:${port}/db`) }),
        (error: unknown) => {
          assert.ok(error instanceof StoreUnavailableError);
          assert.match(error.message, /store unavailable/);
          return true;
        },
      );
    });
  });

  void it("fails fast when the server refuses TLS and sslmode=require", async () => {
    await withFakePostgres({ refuseTls: true }, async ({ port }) => {
      await assert.rejects(
        connectPostgres({ databaseUrl: parseDatabaseUrl(`postgresql://user:pw@127.0.0.1:${port}/db?sslmode=require`) }),
        (error: unknown) => {
          assert.ok(error instanceof StoreUnavailableError);
          assert.match(error.message, /store unavailable/);
          return true;
        },
      );
    });
  });

  void it("fails fast with StoreUnavailableError when the database is unreachable", async () => {
    // Bind and close a port so the connect is refused deterministically.
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const address = probe.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    await assert.rejects(
      connectPostgres({ databaseUrl: parseDatabaseUrl(`postgresql://user:pw@127.0.0.1:${port}/db`) }),
      (error: unknown) => {
        assert.ok(error instanceof StoreUnavailableError);
        assert.match(error.message, /store unavailable/);
        return true;
      },
    );
  });
});

after(() => {
  // The fake servers close their sockets in withFakePostgres; nothing
  // else to release here.
});
