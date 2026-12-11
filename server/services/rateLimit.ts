import { NAMESPACE_SEPARATOR, storeKey, storeNamespaceOf } from "../models/store.ts";
import type { StoreNamespace } from "../models/store.ts";
import type { StateStore } from "./ports.ts";

// The per-identity rate-limit service (issue 25): fixed-window counters
// written through the one StateStore contract, so the counters are
// durable on the deployed daily and shared across server instances.
// The counter key is "rate-limits/<scope>-<subject>-<window index>",
// so one identity has one budget per limited route scope; the subject
// is hex-encoded because the store key pattern is [a-z0-9-]. The first
// request of a new window deletes the previous window's counter, so
// one identity keeps at most two rows per scope. A read-modify-write
// would race across awaits; the contract's atomic increment() is the
// whole point of this service.

/** The state-store namespace holding every rate-limit counter. */
export const RATE_LIMITS_NAMESPACE: StoreNamespace = storeNamespaceOf("rate-limits");

/** Fields of createRateLimiter. */
export interface CreateRateLimiterOptions {
  readonly store: StateStore;
  /** How many requests one identity may spend per window on one scope. */
  readonly limit: number;
  /** The fixed-window length, in seconds. */
  readonly windowSeconds: number;
  /** Injectable clock in seconds since the epoch; defaults to Date.now()/1000. */
  readonly now?: () => number;
}

/** Fields of one consumption attempt. */
export interface ConsumeOptions {
  /** The authenticated identity's subject: the counter is per identity. */
  readonly subject: string;
  /** The limited route's scope slug, e.g. "review-verdicts". */
  readonly scope: string;
}

/** The decision of one consumption attempt. */
export interface RateLimitDecision {
  /** False when the identity's budget for this scope is exhausted. */
  readonly allowed: boolean;
  /** Requests left in the current window, never negative. */
  readonly remaining: number;
  /** Seconds until the window rolls over; the Retry-After of the 429. */
  readonly retryAfterSeconds: number;
}

/** The rate limiter handed to the route table. */
export interface RateLimiter {
  consume(options: ConsumeOptions): Promise<RateLimitDecision>;
}

/**
 * Encodes a subject into the store-key alphabet: each UTF-16 code unit
 * as four lowercase hex digits. Injective, pure, and always valid
 * inside the [a-z0-9-] identifier pattern whatever the IdP subject is.
 */
function subjectSlug(subject: string): string {
  let slug = "";
  for (let index = 0; index < subject.length; index += 1) {
    slug += (subject.charCodeAt(index) & 0xffff).toString(16).padStart(4, "0");
  }
  return slug;
}

/** The counter key of one identity, scope and window. */
function counterKey(options: { readonly subject: string; readonly scope: string; readonly windowIndex: number }) {
  const { subject, scope, windowIndex } = options;
  return storeKey(`${RATE_LIMITS_NAMESPACE}${NAMESPACE_SEPARATOR}${scope}-${subjectSlug(subject)}-${windowIndex}`);
}

/** Creates the per-identity, per-scope fixed-window rate limiter. */
export function createRateLimiter(options: CreateRateLimiterOptions): RateLimiter {
  const { store, limit, windowSeconds } = options;
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  return {
    async consume(consumeOptions) {
      const { subject, scope } = consumeOptions;
      const at = now();
      const windowIndex = Math.floor(at / windowSeconds);
      const count = await store.increment({
        key: counterKey({ subject, scope, windowIndex }),
        delta: 1,
      });
      if (count === 1) {
        // First request of a new window: drop the previous window's
        // counter so one identity keeps at most two rows per scope.
        await store.delete(counterKey({ subject, scope, windowIndex: windowIndex - 1 }));
      }
      const retryAfterSeconds = Math.max(1, (windowIndex + 1) * windowSeconds - at);
      return {
        allowed: count <= limit,
        remaining: Math.max(0, limit - count),
        retryAfterSeconds,
      };
    },
  };
}
