// Server settings for the OIDC auth module of issue 18, parsed once at
// the composition root from the environment. Secrets live in a
// protected brand and are never logged.

export type IssuerUrl = string & { readonly brand: "IssuerUrl" };
export type ClientIdentifier = string & { readonly brand: "ClientIdentifier" };
export type ClientSecret = string & { readonly brand: "ClientSecret" };
export type BaseUrl = string & { readonly brand: "BaseUrl" };
export type RedirectPath = string & { readonly brand: "RedirectPath" };

/** Claim-validation leeway mandated by issue 18, in seconds. */
export const CLOCK_LEEWAY_SECONDS = 60;
/** Server-side session lifetime, in seconds. */
export const SESSION_TTL_SECONDS = 3600;
/** Name of the session cookie. */
export const SESSION_COOKIE_NAME = "sid";
/** Default listen port of the composition root. */
export const DEFAULT_PORT = 3000;

export type AuthSettings = {
  readonly issuer: IssuerUrl;
  readonly clientId: ClientIdentifier;
  readonly clientSecret: ClientSecret;
  readonly baseUrl: BaseUrl;
  readonly callbackPath: RedirectPath;
  readonly postLoginPath: RedirectPath;
  readonly postLogoutPath: RedirectPath;
  readonly secureCookies: boolean;
};

export class SettingsError extends Error {
  override readonly name = "SettingsError";
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (value === undefined || value === "") {
    throw new SettingsError(`missing required environment variable ${name}`);
  }
  return value;
}

function urlWithoutTrailingSlash(value: string, name: string): string {
  if (!/^https?:\/\/.+/.test(value)) {
    throw new SettingsError(`${name} must be an absolute http(s) URL`);
  }
  return value.replace(/\/+$/, "");
}

function pathStartingWithSlash(value: string, name: string): string {
  if (!value.startsWith("/")) {
    throw new SettingsError(`${name} must be an absolute path`);
  }
  return value;
}

/** Parse and validate the auth settings from the process environment. */
export function parseAuthSettings(env: NodeJS.ProcessEnv): AuthSettings {
  const baseUrl = urlWithoutTrailingSlash(required(env, "AUTH_BASE_URL"), "AUTH_BASE_URL");
  const issuer = urlWithoutTrailingSlash(required(env, "AUTH_ISSUER"), "AUTH_ISSUER");
  return {
    issuer: issuer as IssuerUrl,
    clientId: required(env, "AUTH_CLIENT_ID") as ClientIdentifier,
    clientSecret: required(env, "AUTH_CLIENT_SECRET") as ClientSecret,
    baseUrl: baseUrl as BaseUrl,
    callbackPath: "/auth/callback" as RedirectPath,
    postLoginPath: pathStartingWithSlash(env["AUTH_POST_LOGIN_PATH"] ?? "/", "AUTH_POST_LOGIN_PATH") as RedirectPath,
    postLogoutPath: pathStartingWithSlash(env["AUTH_POST_LOGOUT_PATH"] ?? "/", "AUTH_POST_LOGOUT_PATH") as RedirectPath,
    secureCookies: env["NODE_ENV"] === "production",
  };
}

/** Absolute redirect URI registered at the IdP for this server. */
export function callbackUrl(settings: AuthSettings): string {
  return `${settings.baseUrl}${settings.callbackPath}`;
}

/** Absolute URL the browser returns to after a successful login. */
export function postLoginUrl(settings: AuthSettings): string {
  return `${settings.baseUrl}${settings.postLoginPath}`;
}

/** Absolute URL the browser returns to after logout at the IdP. */
export function postLogoutUrl(settings: AuthSettings): string {
  return `${settings.baseUrl}${settings.postLogoutPath}`;
}
