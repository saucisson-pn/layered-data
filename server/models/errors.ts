// Typed domain errors of the server. Causes are preserved through the
// Error cause chain; nothing is swallowed. Constructors take a single
// named-parameters object so call sites read as named assignments.

/** Fields of an HttpError. */
export interface HttpErrorFields {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly cause?: unknown;
}

/** HTTP-layer error carrying a truthful status and a stable code. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  /** @param fields named fields: status, code, message, optional cause */
  constructor(fields: HttpErrorFields) {
    super(fields.message, { cause: fields.cause });
    this.name = "HttpError";
    this.status = fields.status;
    this.code = fields.code;
  }
}

/** Fields of an InvalidStoreKeyError. */
export interface InvalidStoreKeyFields {
  readonly key: string;
  readonly cause?: unknown;
}

/** Thrown when a raw string fails store-key validation. */
export class InvalidStoreKeyError extends Error {
  /** @param fields named fields: the rejected key, optional cause */
  constructor(fields: InvalidStoreKeyFields) {
    super(`invalid store key: ${JSON.stringify(fields.key)}`, { cause: fields.cause });
    this.name = "InvalidStoreKeyError";
  }
}
