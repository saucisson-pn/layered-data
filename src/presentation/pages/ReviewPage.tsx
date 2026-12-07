import { useCallback, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { logEvent } from "../../infrastructure/logging.ts";
import type { AuthState } from "../../models/auth.ts";
import type { ProposedTest, VerdictRecordView } from "../../models/reviewPanel.ts";
import { loadPendingTests } from "../../services/reviewPanel.ts";
import type { PullRequestsSource, VerdictsPort } from "../../services/reviewPanel.ts";
import { ReviewPanelView } from "../ReviewPanelView.tsx";

// The /review page container (issue 21): loads the pending proposed
// tests through the injected ports and forwards accept/refuse actions
// to the verdicts endpoint. Hidden from visitors: an anonymous visitor
// gets the sign-in prompt, never the panel.

/** Props of the ReviewPage container. */
export interface ReviewPageProps {
  readonly auth: AuthState;
  readonly source: PullRequestsSource;
  readonly verdicts: VerdictsPort;
}

/** The load state of the panel data. */
type PanelStatus = "loading" | "error" | "ready";

/** The authenticated review panel page. */
export function ReviewPage(props: ReviewPageProps): ReactElement {
  const [status, setStatus] = useState<PanelStatus>("loading");
  const [pending, setPending] = useState<readonly ProposedTest[]>([]);
  const [recorded, setRecorded] = useState<readonly VerdictRecordView[]>([]);

  const refresh = useCallback(async (): Promise<void> => {
    setStatus("loading");
    try {
      const loaded = await loadPendingTests({ source: props.source, verdicts: props.verdicts });
      setPending(loaded.pending);
      setRecorded(loaded.recorded);
      setStatus("ready");
      logEvent({ level: "DEBUG", event: "review.panel.loaded", fields: { pending: loaded.pending.length, recorded: loaded.recorded.length } });
    } catch (error) {
      setStatus("error");
      logEvent({ level: "ERROR", event: "review.panel.load-failed", fields: { cause: String(error) } });
    }
  }, [props.source, props.verdicts]);

  useEffect(() => {
    if (props.auth.kind === "authenticated") {
      void refresh();
    }
  }, [props.auth.kind, refresh]);

  const record = useCallback(
    async (test: ProposedTest, verdict: "accepted" | "refused", reason?: string) => {
      try {
        await props.verdicts.recordVerdict({ testId: test.testId, pullRequest: test.pullRequest, verdict, reason });
        logEvent({ level: "INFO", event: "review.verdict.recorded", fields: { testId: test.testId, verdict } });
        await refresh();
      } catch (error) {
        logEvent({ level: "ERROR", event: "review.verdict.failed", fields: { testId: test.testId, cause: String(error) } });
        setStatus("error");
      }
    },
    [props.verdicts, refresh],
  );

  return (
    <ReviewPanelView
      auth={props.auth}
      status={props.auth.kind === "authenticated" ? status : "loading"}
      pending={pending}
      recorded={recorded}
      onAccept={(test) => void record(test, "accepted")}
      onRefuse={(test, reason) => void record(test, "refused", reason)}
    />
  );
}
