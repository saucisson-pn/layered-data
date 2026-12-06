import type { Socket } from "node:net";

/** One message of the server-to-client stream. */
export interface ServerMessage {
  readonly type: string;
  readonly payload: Buffer;
}



// The raw socket of one connection, with message framing on top (issue
// 06): one type byte, int32 length, payload. Extracted from the client
// so each module stays under the per-commit size budget.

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
  send(options: { readonly type: string; readonly payload: Buffer }): void {
    const { type, payload } = options;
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

