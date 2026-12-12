import { lazy, Suspense, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { logEvent } from "./infrastructure/logging.ts";
import { assembleWorkshopCorpus } from "./infrastructure/corpus.ts";
import type { WorkshopCorpus } from "./infrastructure/corpus.ts";
import type { SharedLayersSource } from "./services/workshopLayers.ts";
import type { ModelEditorSessionPort } from "./services/modelEditorSession.ts";
import { observeHealth } from "./services/health.ts";
import type { HealthProbe } from "./services/health.ts";
import { observeAuth } from "./services/auth.ts";
import type { AuthProbe } from "./services/auth.ts";
import type { AuthState } from "./models/auth.ts";
import type { PullRequestsSource, VerdictsPort } from "./services/reviewPanel.ts";
import type { LanguageController } from "./services/language.ts";
import { PROBE_FAILED_CODE } from "./models/health.ts";
import { toastCode } from "./models/toast.ts";
import type { HealthStatus } from "./models/health.ts";
import { useAppTranslation } from "./presentation/i18n.ts";
import { matchRoute, menuEntryOf, pathname } from "./models/route.ts";
import type { Pathname } from "./models/route.ts";
import type { ResolvedTheme } from "./models/theme.ts";
import type { ThemeController } from "./services/theme.ts";
import type { ToastService } from "./services/toast.ts";
import { LoadingState } from "./presentation/LoadingState.tsx";
import { PageShell } from "./presentation/PageShell.tsx";
import { LandingPage } from "./presentation/pages/LandingPage.tsx";
import { NotFoundPage } from "./presentation/pages/NotFoundPage.tsx";
import { ToastProvider, useToastService } from "./presentation/toast.tsx";

// Code splitting (item 43): every route page beyond the landing (the
// first paint) and the 404 (an emergency, never a chunk fetch) loads
// as its own chunk - React.lazy over the dynamic import, the honest
// loading state as the suspense fallback. The shell, the landing and
// the corpus stay in the entry; the editor, the workshop, the review
// panel and the public deep pages pay their cost only when visited.
const HierarchyPage = lazy(async () => ({ default: (await import("./presentation/pages/HierarchyPage.tsx")).HierarchyPage }));
const FormalismsPage = lazy(async () => ({ default: (await import("./presentation/pages/FormalismsPage.tsx")).FormalismsPage }));
const FiliationPage = lazy(async () => ({ default: (await import("./presentation/pages/FiliationPage.tsx")).FiliationPage }));
const TutorialPage = lazy(async () => ({ default: (await import("./presentation/pages/TutorialPage.tsx")).TutorialPage }));
const ViewsPage = lazy(async () => ({ default: (await import("./presentation/pages/ViewsPage.tsx")).ViewsPage }));
const InstallPage = lazy(async () => ({ default: (await import("./presentation/pages/InstallPage.tsx")).InstallPage }));
const WorkshopPage = lazy(async () => ({ default: (await import("./presentation/pages/WorkshopPage.tsx")).WorkshopPage }));
const EditorPage = lazy(async () => ({ default: (await import("./presentation/pages/EditorPage.tsx")).EditorPage }));
const ReviewPage = lazy(async () => ({ default: (await import("./presentation/pages/ReviewPage.tsx")).ReviewPage }));
const PreferencesPage = lazy(async () => ({ default: (await import("./presentation/pages/PreferencesPage.tsx")).PreferencesPage }));

// Root component of the app shell. Its copy is localized through the
// i18n plumbing of issue 04; the t() keys are string literals so the
// extraction gate can see them, and a probe failure stays exposed as a
// stable HealthErrorCode in the data attribute and as an error toast.
// The public pages of item 38 read the corpus assembled once at
// module scope - build-time data, the same snapshot the server's
// catalog serves at boot.

/** The workshop corpus, assembled once: the shell's build-time data. */
const CORPUS: WorkshopCorpus = assembleWorkshopCorpus();

/** Props of the app shell root. */
export interface AppProps {
  readonly probe: HealthProbe;
  readonly authProbe: AuthProbe;
  readonly reviewSource: PullRequestsSource;
  readonly reviewVerdicts: VerdictsPort;
  readonly layers: SharedLayersSource;
  readonly editorSession: ModelEditorSessionPort;
  readonly language: LanguageController;
  readonly theme: ThemeController;
  readonly toasts: ToastService;
}

/** Root component of the app shell, providing the toast region. */
export function App(props: AppProps): ReactElement {
  return (
    <ToastProvider service={props.toasts}>
      <AppShell probe={props.probe} authProbe={props.authProbe} reviewSource={props.reviewSource} reviewVerdicts={props.reviewVerdicts} layers={props.layers} editorSession={props.editorSession} language={props.language} theme={props.theme} />
    </ToastProvider>
  );
}

/** Props of the shell body under the toast provider. */
interface AppShellProps {
  readonly probe: HealthProbe;
  readonly authProbe: AuthProbe;
  readonly reviewSource: PullRequestsSource;
  readonly reviewVerdicts: VerdictsPort;
  readonly layers: SharedLayersSource;
  readonly editorSession: ModelEditorSessionPort;
  readonly language: LanguageController;
  readonly theme: ThemeController;
}

/** The shell body: health probe, theme, route and page content. */
function AppShell(props: AppShellProps): ReactElement {
  const toasts = useToastService();
  const [health, setHealth] = useState<HealthStatus | undefined>(undefined);
  const [auth, setAuth] = useState<AuthState>({ kind: "loading" });
  const { t } = useAppTranslation();
  const [resolved, setResolved] = useState<ResolvedTheme>(props.theme.getResolved());
  // SSR-safe initializer: the static harness render has no window.
  const [currentPath, setCurrentPath] = useState<Pathname>(() => pathname(typeof window === "undefined" ? "/" : window.location.pathname));
  useEffect(
    () =>
      props.theme.subscribe((nextResolved) => {
        setResolved(nextResolved);
      }),
    [props.theme],
  );
  useEffect(() => {
    const onPopState = () => setCurrentPath(pathname(window.location.pathname));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  useEffect(
    () =>
      observeHealth({
        probe: props.probe,
        onStatus: setHealth,
        onProbeError: (error) => {
          // The probe failure is logged as a structured event with the
          // cause preserved, and surfaced as an error toast.
          logEvent({ level: "ERROR", event: "health.probe.failed", fields: { cause: String(error) } });
          toasts.push({ variant: "error", code: toastCode(PROBE_FAILED_CODE) });
        },
      }),
    [props.probe, toasts],
  );
  useEffect(
    () =>
      observeAuth({
        probe: props.authProbe,
        onState: setAuth,
        onProbeError: (error) => {
          logEvent({ level: "ERROR", event: "auth.probe.failed", fields: { cause: String(error) } });
        },
      }),
    [props.authProbe],
  );
  const route = matchRoute(currentPath);
  useEffect(() => {
    logEvent({ level: "DEBUG", event: "route.matched", fields: { kind: route.kind, pathname: currentPath } });
  }, [route.kind, currentPath]);
  const label =
    health === undefined
      ? t("app.health.loading")
      : health.status === "ok"
        ? t("app.health.ok")
        : t("app.health.error");
  return (
    <div data-testid="app-shell" data-health={health?.status}>
      <span data-testid="app-health-label">{label}</span>
      <PageShell resolved={resolved} theme={props.theme} auth={auth} activeMenuEntry={menuEntryOf(route)}>
        <Suspense fallback={<LoadingState />}>
          {health === undefined ? (
            <LoadingState />
          ) : route.kind === "landing" ? (
            <LandingPage corpus={CORPUS} />
          ) : route.kind === "hierarchy" ? (
            <HierarchyPage corpus={CORPUS} />
          ) : route.kind === "formalisms" ? (
            <FormalismsPage corpus={CORPUS} />
          ) : route.kind === "formalism" ? (
            <FormalismsPage corpus={CORPUS} layer={route.layer} />
          ) : route.kind === "filiation" ? (
            <FiliationPage corpusCount={CORPUS.inventory.counts.layers} />
          ) : route.kind === "tutorial" ? (
            <TutorialPage corpus={CORPUS} />
          ) : route.kind === "views" ? (
            <ViewsPage corpus={CORPUS} />
          ) : route.kind === "install" ? (
            <InstallPage corpusCount={CORPUS.inventory.counts.layers} extensionVersion={__EXTENSION_VERSION__} />
          ) : route.kind === "workshop" ? (
            <WorkshopPage auth={auth} corpus={CORPUS} layers={props.layers} />
          ) : route.kind === "editor" ? (
            <EditorPage auth={auth} corpus={CORPUS} session={props.editorSession} />
          ) : route.kind === "review" ? (
            <ReviewPage auth={auth} source={props.reviewSource} verdicts={props.reviewVerdicts} />
          ) : route.kind === "preferences" ? (
            <PreferencesPage auth={auth} language={props.language} theme={props.theme} />
          ) : (
            <NotFoundPage />
          )}
        </Suspense>
      </PageShell>
    </div>
  );
}
