import { AccessCodeTakenError, InvalidAccessCodeRecordError } from "../models/errors.ts";
import {
  ACCESS_CODES_NAMESPACE,
  accessCodeRecordToJson,
  accessCodeStoreKey,
  buildAccessCodeRecord,
  parseAccessCodeRecord,
} from "../models/accessCodes.ts";
import type { AccessCodeRecord } from "../models/accessCodes.ts";
import {
  USERS_NAMESPACE,
  buildUserRecord,
  parseUserRecord,
  userRecordToJson,
  userStoreKey,
} from "../models/users.ts";
import type { UserRecord, UserRole } from "../models/users.ts";
import type { StateStore } from "./ports.ts";

// The account service (issue 28, ADR-0105 draft): every account
// operation goes through the one StateStore contract, exactly like
// the verdict service of issue 08 - the durable PostgreSQL store of
// issue 06 serves these records without any change here. Codes are
// append-only (one account per code, enforced by setIfAbsent), the
// account record is created on demand on first authenticated contact
// and never silently overwritten, and a malformed stored record is
// rejected loudly by the contract parser, never skipped.

/** Fields of resolveAccessCode. */
export interface ResolveAccessCodeOptions {
  readonly store: StateStore;
  readonly accessCodeHash: string;
}

/**
 * Resolves one access-code hash to its record, undefined when no
 * account holds the code. A corrupt stored record throws the typed
 * contract error instead of passing as a miss.
 */
export async function resolveAccessCode(options: ResolveAccessCodeOptions): Promise<AccessCodeRecord | undefined> {
  const raw = await options.store.get(accessCodeStoreKey(options.accessCodeHash));
  if (raw === undefined) {
    return undefined;
  }
  return parseAccessCodeRecord(raw);
}

/** Fields of createCodeAccount. */
export interface CreateCodeAccountOptions {
  readonly store: StateStore;
  readonly subject: string;
  readonly displayName: string;
  readonly accessCodeHash: string;
  /** The creation instant as an ISO 8601 UTC timestamp. */
  readonly now: string;
}

/**
 * Creates the account of one self-chosen access code (the consent
 * route), throwing AccessCodeTakenError when the code already has an
 * account. Both writes are setIfAbsent: a replayed creation can never
 * overwrite an existing record.
 */
export async function createCodeAccount(options: CreateCodeAccountOptions): Promise<UserRecord> {
  const { store, subject, displayName, accessCodeHash, now } = options;
  const code = buildAccessCodeRecord({ subject, issuedAt: now });
  const codeWritten = await store.setIfAbsent({
    key: accessCodeStoreKey(accessCodeHash),
    value: accessCodeRecordToJson(code),
  });
  if (!codeWritten) {
    throw new AccessCodeTakenError({ accessCodeHash });
  }
  const account = buildUserRecord({ subject, displayName, role: "user", createdAt: now });
  const accountWritten = await store.setIfAbsent({
    key: userStoreKey(subject),
    value: userRecordToJson(account),
  });
  if (!accountWritten) {
    // The code was fresh, so this can only be a concurrent creation of
    // the same synthetic subject: the existing record wins, it is
    // returned as-is instead of overwritten.
    const raw = await store.get(userStoreKey(subject));
    if (raw === undefined) {
      throw new InvalidAccessCodeRecordError({ payload: subject, violation: "account record vanished mid-creation" });
    }
    return parseUserRecord(raw);
  }
  return account;
}

/** Fields of ensureAccount. */
export interface EnsureAccountOptions {
  readonly store: StateStore;
  readonly subject: string;
  /** The display name of the first contact; the subject itself when absent. */
  readonly displayName: string | undefined;
  /** The creation instant as an ISO 8601 UTC timestamp. */
  readonly now: string;
}

/**
 * Returns the account of one subject, creating it on demand on first
 * authenticated contact (role "user"). An existing record is returned
 * unchanged - creation is append-only, never an overwrite.
 */
export async function ensureAccount(options: EnsureAccountOptions): Promise<UserRecord> {
  const { store, subject, displayName, now } = options;
  const key = userStoreKey(subject);
  const existing = await store.get(key);
  if (existing !== undefined) {
    return parseUserRecord(existing);
  }
  const account = buildUserRecord({
    subject,
    displayName: displayName ?? subject,
    role: "user",
    createdAt: now,
  });
  const written = await store.setIfAbsent({ key, value: userRecordToJson(account) });
  if (!written) {
    const raw = await store.get(key);
    if (raw === undefined) {
      throw new InvalidAccessCodeRecordError({ payload: subject, violation: "account record vanished mid-creation" });
    }
    return parseUserRecord(raw);
  }
  return account;
}

/** Fields of listAccounts. */
export interface ListAccountsOptions {
  readonly store: StateStore;
}

/**
 * Lists every account record, sorted by creation instant then subject
 * so the listing is stable across store implementations. A corrupt or
 * missing listed record is rejected loudly, never skipped.
 */
export async function listAccounts(options: ListAccountsOptions): Promise<UserRecord[]> {
  const { store } = options;
  const keys = await store.keys(USERS_NAMESPACE);
  const accounts: UserRecord[] = [];
  for (const key of keys) {
    const raw = await store.get(key);
    if (raw === undefined) {
      throw new InvalidAccessCodeRecordError({ payload: key, violation: "listed account record is missing" });
    }
    accounts.push(parseUserRecord(raw));
  }
  accounts.sort((first, second) =>
    first.createdAt === second.createdAt ? (first.subject < second.subject ? -1 : 1) : first.createdAt < second.createdAt ? -1 : 1,
  );
  return accounts;
}

/** Fields of revokeAccount. */
export interface RevokeAccountOptions {
  readonly store: StateStore;
  readonly subject: string;
}

/** The outcome of one account revocation. */
export interface RevocationOutcome {
  readonly existed: boolean;
  /** How many access codes pointing at the subject were removed with the record. */
  readonly revokedAccessCodes: number;
}

/**
 * Revokes one account: deletes the user record and every access code
 * resolving to the subject. existed is false when the subject has no
 * account; the codes are scanned only when the record existed.
 */
export async function revokeAccount(options: RevokeAccountOptions): Promise<RevocationOutcome> {
  const { store, subject } = options;
  const key = userStoreKey(subject);
  const existing = await store.get(key);
  if (existing === undefined) {
    return { existed: false, revokedAccessCodes: 0 };
  }
  await store.delete(key);
  let revokedAccessCodes = 0;
  for (const codeKey of await store.keys(ACCESS_CODES_NAMESPACE)) {
    const raw = await store.get(codeKey);
    if (raw === undefined) {
      throw new InvalidAccessCodeRecordError({ payload: codeKey, violation: "listed access-code record is missing" });
    }
    if (parseAccessCodeRecord(raw).subject === subject) {
      await store.delete(codeKey);
      revokedAccessCodes += 1;
    }
  }
  return { existed: true, revokedAccessCodes };
}

/** Fields of effectiveRole. */
export interface EffectiveRoleOptions {
  readonly store: StateStore;
  readonly subject: string;
  /** The ADMIN_SUBJECTS bootstrap override, undefined when unset. */
  readonly adminSubjects: readonly string[] | undefined;
}

/**
 * Resolves the effective role of one subject: "admin" when the subject
 * is listed in the ADMIN_SUBJECTS bootstrap override or holds an
 * admin record; the record's role otherwise; undefined when no
 * account exists.
 */
export async function effectiveRole(options: EffectiveRoleOptions): Promise<UserRole | undefined> {
  const { store, subject, adminSubjects } = options;
  if (adminSubjects?.includes(subject)) {
    return "admin";
  }
  const raw = await store.get(userStoreKey(subject));
  if (raw === undefined) {
    return undefined;
  }
  return parseUserRecord(raw).role;
}
