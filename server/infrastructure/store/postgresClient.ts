import { createHash, createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import { connect as connectTcp } from "node:net";
import type { Socket } from "node:net";
import { connect as connectTls } from "node:tls";
import { PostgresError, StoreUnavailableError } from "../../models/errors.ts";
import type { ParsedDatabaseUrl } from "../../models/database.ts";
import { logEvent } from "../logger.ts";

// The PostgreSQL wire protocol (v3), implemented on the Node standard
// library only: the server stays zero-runtime-dependency (rebuild
// charter). One TCP connection (optionally upgraded to TLS), startup,
// the password auth methods (cleartext, MD5, SCRAM-SHA-256) and the
// extended query protocol with text parameters. Queries are serialized
// on the single connection. The password never appears in logs or
// errors.

/** Protocol version 3.0 in the startup message. */
const PROTOCOL_VERSION = 196608;
/** The SSLRequest message code. */
const SSL_REQUEST_CODE = 80877103;
/** Connect timeout; a hung database fails the boot fast. */
const CONNECT_TIMEOUT_MS = 10000;
/** Authentication request codes of the 'R' message. */
const AUTH_OK = 0;
const AUTH_CLEARTEXT_PASSWORD = 3;
const AUTH_MD5_PASSWORD = 5;
const AUTH_SASL = 10;
const AUTH_SASL_CONTINUE = 11;
const AUTH_SASL_FINAL = 12;
/** The one SASL mechanism this client implements. */
const SCRAM_MECHANISM = "SCRAM-SHA-256";
/** Key length of SCRAM-SHA-256 (SHA-256 output). */
const SCRAM_KEY_LENGTH = 32;
/** Nonce length of the client-first message, in raw bytes. */
const SCRAM_NONCE_BYTES = 18;

/** One query parameter, encoded in text format at Bind. */
export type PostgresParam = string | number | boolean | null;

/** The result of one query: text rows (null for SQL NULL) and the command tag. */
export interface PostgresQueryResult {
  readonly rows: readonly (readonly (string | null)[])[];
  readonly commandTag: string;
}

/** A connected client: one connection, queries serialized on it. */
export interface PostgresClient {
  query(options: { readonly text: string; readonly params?: readonly PostgresParam[] }): Promise<PostgresQueryResult>;
  end(): Promise<void>;
}

/** One message of the server-to-client stream. */
interface ServerMessage {
  readonly type: string;
  readonly payload: Buffer;
}

/** Reads one NUL-terminated string at offset; returns it and the next offset. */
function readCString(buffer: Buffer, offset: number): [string, number] {
  const end = buffer.indexOf(0, offset);
  if (end === -1) {
    return [buffer.toString("utf8", offset), buffer.length];
  }
  return [buffer.toString("utf8", offset, end), end + 1];
}

/** Parses an ErrorResponse payload into a typed PostgresError. */
function parseErrorResponse(payload: Buffer): PostgresError {
  let severity = "ERROR";
  let code = "";
  let message = "";
  let detail = "";
  let offset = 0;
  while (offset < payload.length && (payload[offset] ?? 0) !== 0) {
    const fieldType = String.fromCharCode(payload[offset] ?? 0);
    const [value, next] = readCString(payload, offset + 1);
    offset = next;
    if (fieldType === "S") severity = value;
    if (fieldType === "C") code = value;
    if (fieldType === "M") message = value;
    if (fieldType === "D") detail = value;
  }
  return new PostgresError({ severity, code, message: detail === "" ? message : `${message}: ${detail}` });
}

/** The MD5 password response: "md5" + md5hex(md5hex(password+user)+salt). */
export function md5PasswordResponse(options: {
  readonly password: string;
  readonly user: string;
  readonly salt: Buffer;
}): string {
  const { password, user, salt } = options;
  const inner = createHash("md5").update(password + user, "utf8").digest("hex");
  const outer = createHash("md5").update(Buffer.concat([Buffer.from(inner, "utf8"), salt])).digest("hex");
  return `md5${outer}`;
}

/** The SCRAM-SHA-256 salted password: PBKDF2-HMAC-SHA256, 32 bytes. */
export function scramSaltedPassword(options: {
  readonly password: string;
  readonly salt: Buffer;
  readonly iterations: number;
}): Buffer {
  const { password, salt, iterations } = options;
  return pbkdf2Sync(password, salt, iterations, SCRAM_KEY_LENGTH, "sha256");
}

/** Fields shared by the SCRAM proof computations: the full AuthMessage. */
interface ScramAuthMessage {
  readonly clientFirstBare: string;
  readonly serverFirst: string;
  readonly clientFinalWithoutProof: string;
}

function authMessage(parts: ScramAuthMessage): string {
  return `${parts.clientFirstBare},${parts.serverFirst},${parts.clientFinalWithoutProof}`;
}

function hmac(key: Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

/**
 * The SCRAM client proof: ClientKey XOR HMAC(StoredKey, AuthMessage),
 * where StoredKey = SHA256(HMAC(SaltedPassword, "Client Key")).
 */
export function scramClientProof(options: ScramAuthMessage & { readonly saltedPassword: Buffer }): Buffer {
  const clientKey = hmac(options.saltedPassword, "Client Key");
  const storedKey = createHash("sha256").update(clientKey).digest();
  const signature = hmac(storedKey, authMessage(options));
  const proof = Buffer.alloc(clientKey.length);
  for (let index = 0; index < clientKey.length; index += 1) {
    const keyByte = clientKey[index] ?? 0;
    const signatureByte = signature[index] ?? 0;
    proof[index] = keyByte ^ signatureByte;
  }
  return proof;
}

/**
 * The SCRAM server signature the client verifies in the server-final
 * message: HMAC(ServerKey, AuthMessage), ServerKey = HMAC(SaltedPassword,
 * "Server Key").
 */
export function scramServerSignature(options: ScramAuthMessage & { readonly saltedPassword: Buffer }): Buffer {
  const serverKey = hmac(options.saltedPassword, "Server Key");
  return hmac(serverKey, authMessage(options));
}

/** The raw socket of one connection, with message framing on top. */
class WireConnection {
  private socket: Socket | null = null;
  private buffer = Buffer.alloc(0);
  private waiter: ((message: ServerMessage) => void) | null = null;
  private rejecter: ((error: Error) => void) | null = null;
  private readonly pending: ServerMessage[] = [];
  private fatal: Error | null = null;

  /** Attaches the framing to a connected (possibly TLS) socket. */
  attach(socket: Socket): void {
    this.socket = socket;
    socket.on("data", (chunk: Buffer) => this.handleData(chunk));
    socket.on("error", (error: Error) => this.fail(error));
    socket.on("close", () => this.fail(new Error("connection closed")));
  }

  private handleData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      if (this.buffer.length < 5) return;
      // The int32 length counts itself, so a typed message is
      // 1 (type) + length bytes and its payload starts at offset 5.
      const length = this.buffer.readInt32BE(1);
      if (this.buffer.length < 1 + length) return;
      const type = String.fromCharCode(this.buffer[0] ?? 0);
      const payload = this.buffer.subarray(5, 1 + length);
      this.buffer = this.buffer.subarray(1 + length);
      const message: ServerMessage = { type, payload };
      if (this.waiter !== null) {
        const waiter = this.waiter;
        this.waiter = null;
        this.rejecter = null;
        waiter(message);
      } else {
        this.pending.push(message);
      }
    }
  }

  private fail(error: Error): void {
    if (this.fatal === null) {
      this.fatal = error;
      if (this.rejecter !== null) {
        const rejecter = this.rejecter;
        this.waiter = null;
        this.rejecter = null;
        rejecter(error);
      }
    }
  }

  /** The next server message; rejects on a connection failure. */
  next(): Promise<ServerMessage> {
    if (this.fatal !== null) return Promise.reject(this.fatal);
    const queued = this.pending.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      this.waiter = resolve;
      this.rejecter = reject;
    });
  }

  /** Sends one typed message: type byte, int32 length, payload. */
  send(type: string, payload: Buffer): void {
    const message = Buffer.alloc(5 + payload.length);
    message.write(type, 0, "latin1");
    message.writeInt32BE(payload.length + 4, 1);
    payload.copy(message, 5);
    this.socket?.write(message);
  }

  /** Sends one untyped message (startup, SSLRequest). */
  sendRaw(payload: Buffer): void {
    this.socket?.write(payload);
  }

  destroy(): void {
    this.socket?.destroy();
  }
}

/** Opens the TCP connection with a connect timeout. */
function openSocket(databaseUrl: ParsedDatabaseUrl): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connectTcp({ host: databaseUrl.host, port: databaseUrl.port });
    const cleanup = (): void => {
      socket.removeListener("connect", onConnect);
      socket.removeListener("error", onError);
      socket.removeListener("timeout", onTimeout);
    };
    const onConnect = (): void => {
      cleanup();
      socket.setTimeout(0);
      resolve(socket);
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    const onTimeout = (): void => {
      cleanup();
      socket.destroy();
      reject(new Error(`connect timeout after ${CONNECT_TIMEOUT_MS}ms`));
    };
    socket.setTimeout(CONNECT_TIMEOUT_MS);
    socket.once("connect", onConnect);
    socket.once("error", onError);
    socket.once("timeout", onTimeout);
  });
}

/** Sends the SSLRequest and reports whether the server accepts TLS. */
function requestSsl(socket: Socket): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const request = Buffer.alloc(8);
    request.writeInt32BE(8, 0);
    request.writeInt32BE(SSL_REQUEST_CODE, 4);
    const cleanup = (): void => {
      socket.removeListener("data", onData);
      socket.removeListener("error", onError);
    };
    const onData = (chunk: Buffer): void => {
      cleanup();
      resolve(chunk.length > 0 && chunk[0] === "S".charCodeAt(0));
    };
    const onError = (error: Error): void => {
      cleanup();
      reject(error);
    };
    socket.once("data", onData);
    socket.once("error", onError);
    socket.write(request);
  });
}

/** Upgrades the socket to TLS, with certificate verification on. */
function upgradeTls(options: { readonly socket: Socket; readonly databaseUrl: ParsedDatabaseUrl }): Promise<Socket> {
  const { socket, databaseUrl } = options;
  return new Promise((resolve, reject) => {
    const tlsSocket = connectTls({ socket, servername: databaseUrl.host, rejectUnauthorized: true });
    tlsSocket.once("secureConnect", () => resolve(tlsSocket));
    tlsSocket.once("error", reject);
  });
}

/** Sends the startup message (protocol 3.0, user/database/encoding). */
function sendStartup(connection: WireConnection, databaseUrl: ParsedDatabaseUrl): void {
  const parameters = [
    ["user", databaseUrl.user],
    ["database", databaseUrl.database],
    ["client_encoding", "UTF8"],
    ["application_name", "layered-data"],
  ];
  const parts: Buffer[] = [];
  for (const [key, value] of parameters) {
    parts.push(Buffer.from(`${key}\0${value}\0`, "utf8"));
  }
  parts.push(Buffer.from([0]));
  const payload = Buffer.concat(parts);
  const message = Buffer.alloc(8 + payload.length);
  message.writeInt32BE(8 + payload.length, 0);
  message.writeInt32BE(PROTOCOL_VERSION, 4);
  payload.copy(message, 8);
  connection.sendRaw(message);
}

/** Sends one password/SASL message ('p'). */
function sendPasswordMessage(connection: WireConnection, data: string): void {
  connection.send("p", Buffer.from(`${data}\0`, "utf8"));
}

/** Lists the SASL mechanisms of an AUTH_SASL payload. */
function parseMechanisms(payload: Buffer): string[] {
  const mechanisms: string[] = [];
  let offset = 0;
  while (offset < payload.length) {
    const [mechanism, next] = readCString(payload, offset);
    offset = next;
    if (mechanism !== "") mechanisms.push(mechanism);
  }
  return mechanisms;
}

/** Extracts one "key=value" attribute of a SCRAM message. */
function scramAttribute(message: string, name: string): string {
  const prefix = `${name}=`;
  for (const part of message.split(",")) {
    if (part.startsWith(prefix)) {
      return part.slice(prefix.length);
    }
  }
  throw new Error(`missing SCRAM attribute ${name} in: ${message}`);
}

/**
 * Runs the authentication exchange until AuthenticationOk. Supports
 * cleartext, MD5 and SCRAM-SHA-256; any server ErrorResponse is
 * thrown as a typed PostgresError.
 */
async function authenticate(connection: WireConnection, databaseUrl: ParsedDatabaseUrl): Promise<void> {
  for (;;) {
    const message = await connection.next();
    if (message.type === "E") {
      throw parseErrorResponse(message.payload);
    }
    if (message.type === "N") {
      logEvent({ level: "DEBUG", event: "store.postgres.notice", fields: { message: readCString(message.payload, 1)[0] } });
      continue;
    }
    if (message.type !== "R") {
      continue;
    }
    const code = message.payload.readInt32BE(0);
    if (code === AUTH_OK) {
      return;
    }
    if (code === AUTH_CLEARTEXT_PASSWORD) {
      sendPasswordMessage(connection, databaseUrl.password);
      continue;
    }
    if (code === AUTH_MD5_PASSWORD) {
      const salt = message.payload.subarray(4, 8);
      sendPasswordMessage(
        connection,
        md5PasswordResponse({ password: databaseUrl.password, user: databaseUrl.user, salt }),
      );
      continue;
    }
    if (code === AUTH_SASL) {
      const mechanisms = parseMechanisms(message.payload.subarray(4));
      if (!mechanisms.includes(SCRAM_MECHANISM)) {
        throw new Error(`no supported SASL mechanism offered: ${mechanisms.join(",")}`);
      }
      await scramExchange({ connection, databaseUrl });
      continue;
    }
    throw new Error(`unsupported authentication request code: ${code}`);
  }
}

/** Reads the next 'R' message carrying the expected auth code. */
async function readAuthMessage(connection: WireConnection, expectedCode: number): Promise<Buffer> {
  for (;;) {
    const message = await connection.next();
    if (message.type === "E") {
      throw parseErrorResponse(message.payload);
    }
    if (message.type === "R" && message.payload.readInt32BE(0) === expectedCode) {
      return message.payload;
    }
  }
}

/**
 * One SCRAM-SHA-256 exchange: client-first, server-first, client-final
 * with the proof, then the server-final signature is verified (a
 * mismatch aborts the boot instead of trusting the server blindly).
 */
async function scramExchange(options: { readonly connection: WireConnection; readonly databaseUrl: ParsedDatabaseUrl }): Promise<void> {
  const { connection, databaseUrl } = options;
  const nonce = randomBytes(SCRAM_NONCE_BYTES).toString("base64");
  const clientFirstBare = `n=,r=${nonce}`;
  const mechanism = Buffer.from(`${SCRAM_MECHANISM}\0`, "utf8");
  const initial = Buffer.from(`n,,${clientFirstBare}`, "utf8");
  const payload = Buffer.alloc(mechanism.length + 4 + initial.length);
  mechanism.copy(payload, 0);
  payload.writeInt32BE(initial.length, mechanism.length);
  initial.copy(payload, mechanism.length + 4);
  connection.send("p", payload);

  const serverFirstPayload = await readAuthMessage(connection, AUTH_SASL_CONTINUE);
  const serverFirst = serverFirstPayload.subarray(4).toString("utf8");
  const salt = Buffer.from(scramAttribute(serverFirst, "s"), "base64");
  const iterations = Number.parseInt(scramAttribute(serverFirst, "i"), 10);
  const saltedPassword = scramSaltedPassword({ password: databaseUrl.password, salt, iterations });
  const clientFinalWithoutProof = `c=biws,r=${scramAttribute(serverFirst, "r")}`;
  const proof = scramClientProof({ saltedPassword, clientFirstBare, serverFirst, clientFinalWithoutProof });
  // A SASLResponse is a raw byte string, not a NUL-terminated String:
  // the server compares the message length with strlen(input), so a
  // trailing NUL would be rejected as malformed.
  connection.send("p", Buffer.from(`${clientFinalWithoutProof},p=${proof.toString("base64")}`, "utf8"));

  const serverFinalPayload = await readAuthMessage(connection, AUTH_SASL_FINAL);
  const serverFinal = serverFinalPayload.subarray(4).toString("utf8");
  if (serverFinal.startsWith("e=")) {
    throw new Error(`SCRAM server error: ${serverFinal}`);
  }
  const expected = scramServerSignature({ saltedPassword, clientFirstBare, serverFirst, clientFinalWithoutProof });
  const provided = Buffer.from(scramAttribute(serverFinal, "v"), "base64");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    throw new Error("SCRAM server signature mismatch");
  }
}

/** Waits for the first ReadyForQuery, ignoring parameter/backend-key messages. */
async function awaitReady(connection: WireConnection): Promise<void> {
  for (;;) {
    const message = await connection.next();
    if (message.type === "E") {
      throw parseErrorResponse(message.payload);
    }
    if (message.type === "Z") {
      return;
    }
  }
}

/** Encodes one Bind parameter in text format; null is a -1 length. */
function encodeParam(param: PostgresParam): Buffer | null {
  if (param === null) return null;
  if (typeof param === "string") return Buffer.from(param, "utf8");
  if (typeof param === "boolean") return Buffer.from(param ? "true" : "false", "utf8");
  if (!Number.isFinite(param)) {
    throw new Error(`non-finite number cannot be a query parameter: ${String(param)}`);
  }
  return Buffer.from(String(param), "utf8");
}

/** Parses one DataRow payload into its text values. */
function parseDataRow(payload: Buffer): (string | null)[] {
  const count = payload.readInt16BE(0);
  const values: (string | null)[] = [];
  let offset = 2;
  for (let index = 0; index < count; index += 1) {
    const length = payload.readInt32BE(offset);
    offset += 4;
    if (length === -1) {
      values.push(null);
    } else {
      values.push(payload.toString("utf8", offset, offset + length));
      offset += length;
    }
  }
  return values;
}

/** The client implementation: the extended query protocol on one connection. */
class PostgresClientImpl implements PostgresClient {
  private readonly connection: WireConnection;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(connection: WireConnection) {
    this.connection = connection;
  }

  query(options: { readonly text: string; readonly params?: readonly PostgresParam[] }): Promise<PostgresQueryResult> {
    const run = this.tail.then(() => this.performQuery(options));
    // Keep the serialization chain alive after a failed query.
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async performQuery(options: {
    readonly text: string;
    readonly params?: readonly PostgresParam[];
  }): Promise<PostgresQueryResult> {
    const { text, params = [] } = options;
    const statement = Buffer.from(`\0${text}\0`, "utf8");
    const statementLength = Buffer.alloc(2);
    statementLength.writeInt16BE(0, 0);
    this.connection.send("P", Buffer.concat([statement, statementLength]));

    const encoded = params.map(encodeParam);
    const paramCount = Buffer.alloc(2);
    paramCount.writeInt16BE(encoded.length, 0);
    const formatCount = Buffer.alloc(2);
    formatCount.writeInt16BE(0, 0);
    const resultFormatCount = Buffer.alloc(2);
    resultFormatCount.writeInt16BE(0, 0);
    const parts: Buffer[] = [Buffer.from("\0\0", "utf8"), formatCount, paramCount];
    for (const value of encoded) {
      if (value === null) {
        const nullLength = Buffer.alloc(4);
        nullLength.writeInt32BE(-1, 0);
        parts.push(nullLength);
      } else {
        const length = Buffer.alloc(4);
        length.writeInt32BE(value.length, 0);
        parts.push(length, value);
      }
    }
    parts.push(resultFormatCount);
    this.connection.send("B", Buffer.concat(parts));

    this.connection.send("E", Buffer.concat([Buffer.from("\0", "utf8"), int32(0)]));
    // Sync carries no payload: the message is just 'S' + int32(4).
    this.connection.send("S", Buffer.alloc(0));

    const rows: (string | null)[][] = [];
    let commandTag = "";
    let failure: PostgresError | null = null;
    for (;;) {
      const message = await this.connection.next();
      if (message.type === "D") {
        rows.push(parseDataRow(message.payload));
      } else if (message.type === "C") {
        commandTag = readCString(message.payload, 0)[0];
      } else if (message.type === "E") {
        failure = parseErrorResponse(message.payload);
      } else if (message.type === "Z") {
        break;
      }
    }
    if (failure !== null) {
      throw failure;
    }
    return { rows, commandTag };
  }

  end(): Promise<void> {
    // Terminate carries no payload: 'X' + int32(4).
    this.connection.send("X", Buffer.alloc(0));
    this.connection.destroy();
    return Promise.resolve();
  }
}

/** A 4-byte big-endian int32 buffer. */
function int32(value: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeInt32BE(value, 0);
  return buffer;
}

/**
 * Connects to PostgreSQL and authenticates: plain TCP, or TLS with
 * certificate verification when sslmode=require. Socket-level
 * failures are wrapped in StoreUnavailableError (fail fast at boot);
 * server-reported errors stay typed PostgresErrors.
 */
export async function connectPostgres(options: {
  readonly databaseUrl: ParsedDatabaseUrl;
}): Promise<PostgresClient> {
  const { databaseUrl } = options;
  logEvent({
    level: "DEBUG",
    event: "store.postgres.connecting",
    fields: { host: databaseUrl.host, port: databaseUrl.port, database: databaseUrl.database, sslMode: databaseUrl.sslMode },
  });
  const connection = new WireConnection();
  try {
    let socket = await openSocket(databaseUrl);
    if (databaseUrl.sslMode === "require") {
      const accepted = await requestSsl(socket);
      if (!accepted) {
        throw new Error("server refused TLS but sslmode=require");
      }
      socket = await upgradeTls({ socket, databaseUrl });
    }
    connection.attach(socket);
    sendStartup(connection, databaseUrl);
    await authenticate(connection, databaseUrl);
    await awaitReady(connection);
  } catch (error) {
    connection.destroy();
    if (error instanceof PostgresError) {
      throw error;
    }
    throw new StoreUnavailableError({
      host: databaseUrl.host,
      port: databaseUrl.port,
      database: databaseUrl.database,
      cause: error,
    });
  }
  return new PostgresClientImpl(connection);
}
