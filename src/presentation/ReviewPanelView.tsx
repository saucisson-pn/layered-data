import type { ReactElement } from "react";
import type { AuthState } from "../models/auth.ts";
import type { ProposedTest, VerdictRecordView } from "../models/reviewPanel.ts";
import { useAppTranslation } from "./i18n.ts";

// The pure view of the review panel (issue 21): what the /review page
// renders for each auth state. Kept separate from the container so the
// static harness can render every state through Vite SSR. All copy is
// localized; the t() keys are string literals so the extraction gate
// can see them.

/** Props of the ReviewPanelView component. */
export interface ReviewPanelViewProps {
  readonly auth: AuthState;
  readonly status: "loading" | "error" | "ready";
  readonly pending: readonly ProposedTest[];
  readonly recorded: readonly VerdictRecordView[];
  readonly onAccept: (test: ProposedTest) => void;
  readonly onRefuse: (test: ProposedTest, reason: string) => void;
}

/** The review panel view: sign-in prompt when anonymous, the pending
 * proposed tests with accept/refuse actions when authenticated. */
export function ReviewPanelView(props: ReviewPanelViewProps): ReactElement {
  const { t } = useAppTranslation();
  if (props.auth.kind !== "authenticated") {
    return (
      <article data-testid="review-panel" data-review-status="sign-in-required">
        <h1>{t("review.page.title")}</h1>
        <p>{t("review.page.sign-in-required")}</p>
        <a href="/auth/login">{t("auth.panel.sign-in")}</a>
      </article>
    );
  }
  return (
    <article data-testid="review-panel" data-review-status={props.status}>
      <h1>{t("review.page.title")}</h1>
      {props.status === "loading" ? <p>{t("review.page.loading")}</p> : null}
      {props.status === "error" ? <p role="alert">{t("review.page.error")}</p> : null}
      {props.status === "ready" && props.pending.length === 0 ? <p>{t("review.page.empty")}</p> : null}
      {props.status === "ready" ? (
        <ul data-testid="review-pending-list">
          {props.pending.map((test) => (
            <li key={test.testId} data-testid={`review-test-${test.testId}`}>
              <span>
                {test.testId} (PR #{test.pullRequest})
              </span>{" "}
              <button type="button" data-testid={`review-accept-${test.testId}`} onClick={() => props.onAccept(test)}>
                {t("review.page.accept")}
              </button>{" "}
              <RefuseForm test={test} onRefuse={props.onRefuse} />
            </li>
          ))}
        </ul>
      ) : null}
      {props.recorded.length > 0 ? (
        <section data-testid="review-recorded">
          <h2>{t("review.page.recorded-title")}</h2>
          <ul>
            {props.recorded.map((verdict) => (
              <li key={verdict.testId} data-testid={`review-verdict-${verdict.testId}`}>
                {verdict.testId}: {verdict.verdict}
                {verdict.reason === null ? "" : ` - ${verdict.reason}`}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}

/** Props of the inline RefuseForm. */
interface RefuseFormProps {
  readonly test: ProposedTest;
  readonly onRefuse: (test: ProposedTest, reason: string) => void;
}

/** The inline refuse control: a reason input plus a confirm button. */
function RefuseForm(props: RefuseFormProps): ReactElement {
  const { t } = useAppTranslation();
  return (
    <span data-testid={`review-refuse-form-${props.test.testId}`}>
      <input
        type="text"
        aria-label={t("review.page.reason-placeholder")}
        placeholder={t("review.page.reason-placeholder")}
        data-testid={`review-reason-${props.test.testId}`}
        defaultValue=""
        onChange={(event) => {
          event.currentTarget.dataset.reason = event.currentTarget.value;
        }}
      />{" "}
      <button
        type="button"
        data-testid={`review-refuse-${props.test.testId}`}
        onClick={(event) => {
          const input = event.currentTarget.parentElement?.querySelector("input");
          props.onRefuse(props.test, input?.getAttribute("data-reason") ?? input?.value ?? "");
        }}
      >
        {t("review.page.refuse")}
      </button>
    </span>
  );
}
