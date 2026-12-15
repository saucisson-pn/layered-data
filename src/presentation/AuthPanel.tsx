import type { ReactElement } from "react";
import { logEvent } from "../infrastructure/logging.ts";
import type { AuthState } from "../models/auth.ts";
import { useAppTranslation } from "./i18n.ts";

// The header login panel (issue 20): a sign-in link to /auth/login
// when anonymous, the connected user name with a sign-out link to
// /auth/logout when authenticated, nothing while the /auth/me probe is
// pending. The copy is localized; the t() keys are string literals so
// the extraction gate can see them.

/** Props of the AuthPanel component. */
export interface AuthPanelProps {
  readonly auth: AuthState;
}

/** The header login panel. */
export function AuthPanel(props: AuthPanelProps): ReactElement {
  const { t } = useAppTranslation();
  logEvent({ level: "DEBUG", event: "auth.panel.rendered", fields: { kind: props.auth.kind } });
  if (props.auth.kind === "loading") {
    return <span className="auth-panel" data-testid="auth-panel" data-auth-kind="loading" />;
  }
  if (props.auth.kind === "anonymous") {
    return (
      <span className="auth-panel" data-testid="auth-panel" data-auth-kind="anonymous">
        <a href="/auth/login" data-testid="auth-sign-in">
          {t("auth.panel.sign-in")}
        </a>
      </span>
    );
  }
  return (
    <span className="auth-panel" data-testid="auth-panel" data-auth-kind="authenticated">
      <span data-testid="auth-user-name">{props.auth.name ?? props.auth.subject}</span>{" "}
      {/* The account menu of ADR-0110: the name, the preferences page of
          the account, and the sign-out - one visible group, no hidden
          dropdown. */}
      <a href="/preferences" data-testid="auth-preferences">
        {t("auth.panel.preferences")}
      </a>{" "}
      <a href="/auth/logout" data-testid="auth-sign-out">
        {t("auth.panel.sign-out")}
      </a>
    </span>
  );
}
