// Typed domain errors of the server. Causes are preserved through the
// Error cause chain; nothing is swallowed. Constructors take a single
// named-parameters object so call sites read as named assignments.

/** The closed set of stable HTTP error codes of the server. */
export type HttpErrorCode =
  | "not-found"
  | "method-not-allowed"
  | "malformed-path"
  | "invalid-json"
  | "empty-body"
  | "payload-too-large"
  | "forbidden"
  | "invalid-verdict"
  | "verdict-already-recorded"
  | "internal";

/** Fields of an HttpError. */
export interface HttpErrorFields {
  readonly status: number;
  readonly code: HttpErrorCode;
  readonly message: string;
  readonly cause?: unknown;
}

/** HTTP-layer error carrying a truthful status and a stable code. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: HttpErrorCode;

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

/** Fields of an InvalidConfigError. */
export interface InvalidConfigFields {
  readonly name: string;
  readonly value: string;
  readonly cause?: unknown;
}

/** Thrown when an environment override fails validation at the boundary. */
export class InvalidConfigError extends Error {
  /** @param fields named fields: the rejected setting name and value */
  constructor(fields: InvalidConfigFields) {
    super(`invalid ${fields.name} value: ${JSON.stringify(fields.value)}`, { cause: fields.cause });
    this.name = "InvalidConfigError";
  }
}

/** Fields of an InvalidReviewVerdictError. */
export interface InvalidReviewVerdictFields {
  readonly payload: unknown;
  readonly violation: string;
  readonly cause?: unknown;
}

/** Thrown when a verdict payload fails contract validation at the boundary. */
export class InvalidReviewVerdictError extends Error {
  readonly violation: string;

  /** @param fields named fields: the rejected payload, the violated rule, optional cause */
  constructor(fields: InvalidReviewVerdictFields) {
    super(`invalid review verdict: ${fields.violation}`, { cause: fields.cause });
    this.name = "InvalidReviewVerdictError";
    this.violation = fields.violation;
  }
}

/** Fields of a VerdictAlreadyRecordedError. */
export interface VerdictAlreadyRecordedFields {
  readonly testId: string;
  readonly cause?: unknown;
}

/** Thrown when recording a second verdict for one proposed test (append-only records). */
export class VerdictAlreadyRecordedError extends Error {
  /** @param fields named fields: the proposed test identifier, optional cause */
  constructor(fields: VerdictAlreadyRecordedFields) {
    super(`a verdict is already recorded for ${fields.testId}`, { cause: fields.cause });
    this.name = "VerdictAlreadyRecordedError";
  }
}
