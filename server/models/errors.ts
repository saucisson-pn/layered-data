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
  | "invalid-pagination"
  | "invalid-account"
  | "access-code-taken"
  | "invalid-layer-name"
  | "invalid-layer-source"
  | "invalid-visibility"
  | "formalism-not-frozen"
  | "invalid-gesture"
  | "invalid-editor-session"
  | "session-version-conflict"
  | "staging-refused"
  | "unauthorized"
  | "rate-limited"
  | "internal";

/** Fields of an HttpError. */
export interface HttpErrorFields {
  readonly status: number;
  readonly code: HttpErrorCode;
  readonly message: string;
  /** Extra response headers of this error, e.g. the 429's Retry-After (issue 25). */
  readonly headers?: Readonly<Record<string, string>>;
  readonly cause?: unknown;
}

/** HTTP-layer error carrying a truthful status and a stable code. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: HttpErrorCode;
  readonly headers: Readonly<Record<string, string>> | undefined;

  /** @param fields named fields: status, code, message, optional headers and cause */
  constructor(fields: HttpErrorFields) {
    super(fields.message, { cause: fields.cause });
    this.name = "HttpError";
    this.status = fields.status;
    this.code = fields.code;
    this.headers = fields.headers;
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

/** Fields of a MissingConfigError. */
export interface MissingConfigFields {
  readonly name: string;
  readonly requirement: string;
  readonly cause?: unknown;
}

/** Thrown when a required setting is absent (fail fast, never a fallback). */
export class MissingConfigError extends Error {
  /** @param fields named fields: the missing setting and why it is required */
  constructor(fields: MissingConfigFields) {
    super(`${fields.name} is required: ${fields.requirement}`, { cause: fields.cause });
    this.name = "MissingConfigError";
  }
}

/** Fields of a StoreUnavailableError. */
export interface StoreUnavailableFields {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly cause?: unknown;
}

/**
 * Thrown when the durable store cannot serve at boot. The password is
 * never part of the fields - secrets are never logged or carried in
 * errors.
 */
export class StoreUnavailableError extends Error {
  /** @param fields named fields: the unreachable database, optional cause */
  constructor(fields: StoreUnavailableFields) {
    super(`store unavailable at ${fields.host}:${fields.port}/${fields.database}`, { cause: fields.cause });
    this.name = "StoreUnavailableError";
  }
}

/** Fields of a PostgresError: one ErrorResponse of the wire protocol. */
export interface PostgresErrorFields {
  readonly severity: string;
  readonly code: string;
  readonly message: string;
  readonly cause?: unknown;
}

/** A typed error reported by the PostgreSQL server (ErrorResponse). */
export class PostgresError extends Error {
  readonly severity: string;
  readonly code: string;

  /** @param fields named fields: severity, sqlstate code, message, optional cause */
  constructor(fields: PostgresErrorFields) {
    super(fields.message, { cause: fields.cause });
    this.name = "PostgresError";
    this.severity = fields.severity;
    this.code = fields.code;
  }
}

/** Fields of a MigrationError. */
export interface MigrationErrorFields {
  readonly migration: string;
  readonly cause?: unknown;
}

/** Thrown when one schema migration fails; the boot stops (fail fast). */
export class MigrationError extends Error {
  /** @param fields named fields: the failed migration name, optional cause */
  constructor(fields: MigrationErrorFields) {
    super(`migration failed: ${fields.migration}`, { cause: fields.cause });
    this.name = "MigrationError";
  }
}

/** Fields of an InvalidAuthTokenError. */
export interface InvalidAuthTokenFields {
  readonly violation: string;
  readonly cause?: unknown;
}

/** Thrown when a presented token fails decoding, signature or claim validation. */
export class InvalidAuthTokenError extends Error {
  readonly violation: string;

  /** @param fields named fields: the violated rule, optional cause */
  constructor(fields: InvalidAuthTokenFields) {
    super(`invalid auth token: ${fields.violation}`, { cause: fields.cause });
    this.name = "InvalidAuthTokenError";
    this.violation = fields.violation;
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

/** Fields of an InvalidUserRecordError. */
export interface InvalidUserRecordFields {
  readonly payload: unknown;
  readonly violation: string;
  readonly cause?: unknown;
}

/** Thrown when a user record fails contract validation at the boundary. */
export class InvalidUserRecordError extends Error {
  readonly violation: string;

  /** @param fields named fields: the rejected payload, the violated rule, optional cause */
  constructor(fields: InvalidUserRecordFields) {
    super(`invalid user record: ${fields.violation}`, { cause: fields.cause });
    this.name = "InvalidUserRecordError";
    this.violation = fields.violation;
  }
}

/** Fields of an InvalidLayerOwnershipError. */
export interface InvalidLayerOwnershipFields {
  readonly payload: unknown;
  readonly violation: string;
  readonly cause?: unknown;
}

/** Thrown when a layer-ownership record fails contract validation at the boundary. */
export class InvalidLayerOwnershipError extends Error {
  readonly violation: string;

  /** @param fields named fields: the rejected payload, the violated rule, optional cause */
  constructor(fields: InvalidLayerOwnershipFields) {
    super(`invalid layer ownership: ${fields.violation}`, { cause: fields.cause });
    this.name = "InvalidLayerOwnershipError";
    this.violation = fields.violation;
  }
}

/** Fields of an InvalidAccessCodeRecordError. */
export interface InvalidAccessCodeRecordFields {
  readonly payload: unknown;
  readonly violation: string;
  readonly cause?: unknown;
}

/** Thrown when an access-code record fails contract validation at the boundary. */
export class InvalidAccessCodeRecordError extends Error {
  readonly violation: string;

  /** @param fields named fields: the rejected payload, the violated rule, optional cause */
  constructor(fields: InvalidAccessCodeRecordFields) {
    super(`invalid access code record: ${fields.violation}`, { cause: fields.cause });
    this.name = "InvalidAccessCodeRecordError";
    this.violation = fields.violation;
  }
}

/** Fields of an AccessCodeTakenError. */
export interface AccessCodeTakenFields {
  readonly accessCodeHash: string;
  readonly cause?: unknown;
}

/** Thrown when creating an account behind an access code that already has one (append-only codes). */
export class AccessCodeTakenError extends Error {
  readonly accessCodeHash: string;

  /** @param fields named fields: the already-taken code's hash, optional cause */
  constructor(fields: AccessCodeTakenFields) {
    // The hash is a credential: it never enters the message or the logs.
    super("the access code is already taken", { cause: fields.cause });
    this.name = "AccessCodeTakenError";
    this.accessCodeHash = fields.accessCodeHash;
  }
}

/** Fields of an InvalidSharedLayerRecordError. */
export interface InvalidSharedLayerRecordFields {
  readonly payload: unknown;
  readonly violation: string;
  readonly cause?: unknown;
}

/** Thrown when a shared-layer record fails contract validation at the boundary. */
export class InvalidSharedLayerRecordError extends Error {
  readonly violation: string;

  /** @param fields named fields: the rejected payload, the violated rule, optional cause */
  constructor(fields: InvalidSharedLayerRecordFields) {
    super(`invalid shared layer record: ${fields.violation}`, { cause: fields.cause });
    this.name = "InvalidSharedLayerRecordError";
    this.violation = fields.violation;
  }
}

/** Fields of an InvalidEditorSessionRecordError. */
export interface InvalidEditorSessionRecordFields {
  readonly payload: unknown;
  readonly violation: string;
  readonly cause?: unknown;
}

/** Thrown when an editor-session record fails contract validation at the boundary. */
export class InvalidEditorSessionRecordError extends Error {
  readonly violation: string;

  /** @param fields named fields: the rejected payload, the violated rule, optional cause */
  constructor(fields: InvalidEditorSessionRecordFields) {
    super(`invalid editor session record: ${fields.violation}`, { cause: fields.cause });
    this.name = "InvalidEditorSessionRecordError";
    this.violation = fields.violation;
  }
}

/** Fields of an InvalidModelEditorSessionRecordError. */
export interface InvalidModelEditorSessionRecordFields {
  readonly payload: unknown;
  readonly violation: string;
  readonly cause?: unknown;
}

/** Thrown when a model-editor-session record fails contract validation at the boundary. */
export class InvalidModelEditorSessionRecordError extends Error {
  readonly violation: string;

  /** @param fields named fields: the rejected payload, the violated rule, optional cause */
  constructor(fields: InvalidModelEditorSessionRecordFields) {
    super(`invalid model editor session record: ${fields.violation}`, { cause: fields.cause });
    this.name = "InvalidModelEditorSessionRecordError";
    this.violation = fields.violation;
  }
}

/** Fields of an InvalidFormalismVersionRecordError. */
export interface InvalidFormalismVersionRecordFields {
  readonly payload: unknown;
  readonly violation: string;
  readonly cause?: unknown;
}

/** Thrown when a formalism-version record fails contract validation at the boundary. */
export class InvalidFormalismVersionRecordError extends Error {
  readonly violation: string;

  /** @param fields named fields: the rejected payload, the violated rule, optional cause */
  constructor(fields: InvalidFormalismVersionRecordFields) {
    super(`invalid formalism version record: ${fields.violation}`, { cause: fields.cause });
    this.name = "InvalidFormalismVersionRecordError";
    this.violation = fields.violation;
  }
}
