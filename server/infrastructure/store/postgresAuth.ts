import { createHash, createHmac, pbkdf2Sync } from "node:crypto";

// The password-auth computations of the PostgreSQL wire client (issue
// 06): MD5 password response and SCRAM-SHA-256 (salted password, client
// proof, server signature). Pure functions over Buffers, pinned by
// harnesses/store/postgres-client.test.ts against RFC 7677 vectors.

/** Key length of SCRAM-SHA-256 (SHA-256 output). */
const SCRAM_KEY_LENGTH = 32;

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

function hmac(options: { readonly key: Buffer; readonly data: string }): Buffer {
  return createHmac("sha256", options.key).update(options.data, "utf8").digest();
}

/**
 * The SCRAM client proof: ClientKey XOR HMAC(StoredKey, AuthMessage),
 * where StoredKey = SHA256(HMAC(SaltedPassword, "Client Key")).
 */
export function scramClientProof(options: ScramAuthMessage & { readonly saltedPassword: Buffer }): Buffer {
  const clientKey = hmac({ key: options.saltedPassword, data: "Client Key" });
  const storedKey = createHash("sha256").update(clientKey).digest();
  const signature = hmac({ key: storedKey, data: authMessage(options) });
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
  const serverKey = hmac({ key: options.saltedPassword, data: "Server Key" });
  return hmac({ key: serverKey, data: authMessage(options) });
}

