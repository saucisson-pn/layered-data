import type { Socket } from "node:net";

/** One message of the server-to-client stream. */
export interface ServerMessage {
  readonly type: string;
  readonly payload: Buffer;
}



// Message framing over the raw socket (issue 06), extracted from the
// client so each protocol module stays under the per-commit size
// budget.

/** Layout of a typed message header: type byte, then int32 length (which counts itself), then payload. */
const TYPE_OFFSET = 0;
const LENGTH_OFFSET = 1;
const PAYLOAD_OFFSET = 5;
/** A typed header is 1 type byte + 4 length bytes. */
const HEADER_LENGTH = 5;
/** The type byte is one byte, so a typed message occupies TYPE_BYTES + length on the wire. */
const TYPE_BYTES = 1;

/** The raw socket of one connection, with message framing on top. */
export class WireConnection {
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
      if (this.buffer.length < HEADER_LENGTH) return;
      // The int32 length counts itself, so a typed message is
      // HEADER_LENGTH + (length - 4) payload bytes.
      const length = this.buffer.readInt32BE(LENGTH_OFFSET);
      const messageSize = TYPE_BYTES + length;
      if (this.buffer.length < messageSize) return;
      const type = String.fromCharCode(this.buffer[TYPE_OFFSET] ?? 0);
      const payload = this.buffer.subarray(PAYLOAD_OFFSET, messageSize);
      this.buffer = this.buffer.subarray(messageSize);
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
  send(options: { readonly type: string; readonly payload: Buffer }): void {
    const { type, payload } = options;
    const message = Buffer.alloc(HEADER_LENGTH + payload.length);
    message.write(type, TYPE_OFFSET, "latin1");
    message.writeInt32BE(payload.length + 4, LENGTH_OFFSET);
    payload.copy(message, PAYLOAD_OFFSET);
    this.socket?.write(message);
  }

  /** Sends one untyped message (startup, SSLRequest). */
  sendRaw(payload: Buffer): void {
    this.socket?.write(payload);
  }

  /** Closes the underlying socket; used on boot failure and at shutdown. */
  destroy(): void {
    this.socket?.destroy();
  }
}

