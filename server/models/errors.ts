// Typed domain errors of the server. Causes are preserved through the
// Error cause chain; nothing is swallowed.

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

export class InvalidStoreKeyError extends Error {
  constructor(key: string, options?: { cause?: unknown }) {
    super(`invalid store key: ${JSON.stringify(key)}`, options);
    this.name = "InvalidStoreKeyError";
  }
}
