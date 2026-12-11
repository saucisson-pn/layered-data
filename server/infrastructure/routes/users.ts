import type { RouteHandler } from "../router.ts";
import type { RequestAuth } from "../auth/credentials.ts";
import { AccessCodeTakenError, HttpError } from "../../models/errors.ts";
import type { AuthConfig } from "../../models/settings.ts";
import { codeAccountSubject } from "../../models/accessCodes.ts";
import {
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_CONFLICT,
  HTTP_STATUS_CREATED,
  HTTP_STATUS_FORBIDDEN,
  HTTP_STATUS_NOT_FOUND,
  HTTP_STATUS_OK,
  MAX_BODY_BYTES,
  readJsonBody,
  sendJson,
  parseListPagination,
} from "../http.ts";
import { hashAccessCode } from "../auth/accessCodes.ts";
import { logEvent } from "../logger.ts";
import type { StateStore } from "../../services/ports.ts";
import { createCodeAccount, effectiveRole, listAccounts, revokeAccount } from "../../services/users.ts";
import { userRecordToJson } from "../../models/users.ts";

// The user-surface routes of issue 28 (ADR-0105 draft): the consent
// account creation behind a self-chosen access code, and the minimal
// administration surface. POST /api/users is public by design - the
// consent flow is how an anonymous workshop user becomes an account
// holder, and the code itself is the credential; both /api/admin/*
// routes are credential-checked and gated on the effective admin
// role (the record's role, or the ADMIN_SUBJECTS bootstrap override).
// Errors are truthful typed codes: 400 invalid-account, 409
// access-code-taken, 403 forbidden, 404 not-found. Neither a clear
// code nor its hash is ever logged.

/** The minimum length of a self-chosen access code, after trimming. */
export const MIN_ACCESS_CODE_LENGTH = 8;

/** Fields of the account-creation body read. */
interface AccountBody {
  readonly displayName: string;
  readonly accessCode: string;
}

/**
 * Shape-validates the consent body: a JSON object with a non-empty
 * display_name and an access_code of at least MIN_ACCESS_CODE_LENGTH
 * characters after trimming. Any violation throws the 400.
 */
function parseAccountBody(payload: unknown): AccountBody {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-account", message: "the body must be a JSON object" });
  }
  // Justification: the typeof/null/array checks above narrow to a record.
  const record = payload as Record<string, unknown>;
  const displayName = record["display_name"];
  if (typeof displayName !== "string" || displayName.trim() === "") {
    throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-account", message: "display_name must be a non-empty string" });
  }
  const accessCode = record["access_code"];
  if (typeof accessCode !== "string" || accessCode.trim().length < MIN_ACCESS_CODE_LENGTH) {
    throw new HttpError({
      status: HTTP_STATUS_BAD_REQUEST,
      code: "invalid-account",
      message: `access_code must be a string of at least ${MIN_ACCESS_CODE_LENGTH} characters`,
    });
  }
  return { displayName: displayName.trim(), accessCode: accessCode.trim() };
}

/** Handles POST /api/users: the consent account creation, 201 on success. */
export const createUserHandler: RouteHandler = async ({ request, response, context }) => {
  const payload = await readJsonBody({ request, limitBytes: MAX_BODY_BYTES });
  const body = parseAccountBody(payload);
  const accessCodeHash = hashAccessCode({ code: body.accessCode });
  const subject = codeAccountSubject(accessCodeHash);
  try {
    const account = await createCodeAccount({
      store: context.store,
      subject,
      displayName: body.displayName,
      accessCodeHash,
      now: new Date().toISOString(),
    });
    // The subject of a consent account embeds the access-code hash - never logged.
    logEvent({ level: "INFO", event: "users.account.created", fields: { role: account.role } });
    sendJson({ response, status: HTTP_STATUS_CREATED, payload: userRecordToJson(account) });
  } catch (error) {
    if (error instanceof AccessCodeTakenError) {
      throw new HttpError({
        status: HTTP_STATUS_CONFLICT,
        code: "access-code-taken",
        message: "the access code is already taken",
        cause: error,
      });
    }
    throw error;
  }
};

/** Fields of createAdminRoutes. */
export interface CreateAdminRoutesOptions {
  readonly config: AuthConfig;
}

/** The admin route handlers of one configuration. */
export interface AdminRoutes {
  readonly listUsers: RouteHandler;
  readonly revokeUser: RouteHandler;
}

/**
 * Gates one admin call on the effective admin role: the record's
 * role, or the ADMIN_SUBJECTS bootstrap override. A non-admin
 * account gets the truthful 403, an anonymous caller never reaches
 * this code (the routes are credential-checked).
 */
async function requireAdmin(call: { readonly store: StateStore; readonly auth: RequestAuth | undefined; readonly config: AuthConfig }): Promise<void> {
  const subject = call.auth?.identity.subject;
  if (subject === undefined) {
    throw new HttpError({ status: HTTP_STATUS_FORBIDDEN, code: "forbidden", message: "the administration surface requires the admin role" });
  }
  const role = await effectiveRole({ store: call.store, subject, adminSubjects: call.config.adminSubjects });
  if (role !== "admin") {
    throw new HttpError({ status: HTTP_STATUS_FORBIDDEN, code: "forbidden", message: "the administration surface requires the admin role" });
  }
}

/** Creates the /api/admin/users route handlers. */
export function createAdminRoutes(options: CreateAdminRoutesOptions): AdminRoutes {
  const { config } = options;
  const listUsers: RouteHandler = async ({ request, response, auth, context }) => {
    await requireAdmin({ store: context.store, auth, config });
    const { limit, offset } = parseListPagination({ request });
    const all = await listAccounts({ store: context.store });
    const accounts = all.slice(offset, offset + limit);
    logEvent({ level: "INFO", event: "users.admin.listed", fields: { count: accounts.length, total: all.length, limit, offset } });
    sendJson({
      response,
      status: HTTP_STATUS_OK,
      payload: { users: accounts.map(userRecordToJson), total: all.length, limit, offset },
    });
  };
  const revokeUser: RouteHandler = async ({ request, response, auth, context }) => {
    await requireAdmin({ store: context.store, auth, config });
    const payload = await readJsonBody({ request, limitBytes: MAX_BODY_BYTES });
    if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
      throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-account", message: "the body must be a JSON object" });
    }
    // Justification: the typeof/null/array checks above narrow to a record.
    const record = payload as Record<string, unknown>;
    const subject = record["subject"];
    if (typeof subject !== "string" || subject.trim() === "") {
      throw new HttpError({ status: HTTP_STATUS_BAD_REQUEST, code: "invalid-account", message: "subject must be a non-empty string" });
    }
    const outcome = await revokeAccount({ store: context.store, subject });
    if (!outcome.existed) {
      throw new HttpError({ status: HTTP_STATUS_NOT_FOUND, code: "not-found", message: `no account record for ${subject}` });
    }
    logEvent({ level: "INFO", event: "users.admin.revoked", fields: { accessCodes: outcome.revokedAccessCodes } });
    sendJson({
      response,
      status: HTTP_STATUS_OK,
      payload: { revoked: true, subject, access_codes_revoked: outcome.revokedAccessCodes },
    });
  };
  return { listUsers, revokeUser };
}
