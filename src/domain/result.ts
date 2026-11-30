/**
 * Domain result type (ADR-0008 D1): expected errors are values, so a
 * fallible operation returns a Result instead of throwing. The
 * discriminated union on `ok` keeps every match exhaustive.
 */
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

/** Wrap a success value. */
export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

/** Wrap a typed error value. */
export function err<E>(error: E): Result<never, E> {
  return { ok: false, error };
}

/** Type guard narrowing a Result to its success variant. */
export function isOk<T, E>(result: Result<T, E>): result is { ok: true; value: T } {
  return result.ok;
}
