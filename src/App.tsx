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
import type { Pathname, Route } from "./models/route.ts";
import type { ResolvedTheme } from "./models/theme.ts";
import type { ThemeController } from "./services/theme.ts";
import type { ToastService } from "./services/toast.ts";
import { LoadingState } from "./presentation/LoadingState.tsx";
import { PageShell } from "./presentation/PageShell.tsx";
import { LandingPage } from "./presentation/pages/LandingPage.tsx";
import { NotFoundPage } from "./presentation/pages/NotFoundPage.tsx";
import { ToastProvider, useToastService } from "./presentation/toast.tsx";

// Code splitting (item 43): every route page beyond the landing and
// the 404 loads as its own chunk - React.lazy over the dynamic import,
// the honest loading state as the suspense fallback. The landing and
// the 404 ship in the entry chunk, never a chunk fetch; the 404 also
// renders without waiting on the corpus, so the emergency page stays
// reachable when a load fails. The corpus sources ship as static
// assets, fetched once after mount - out of the measured JavaScript
// budget; the corpus-dependent pages (the landing among them, it
// displays the corpus's measured counts) show the honest loading state
// until the corpus has answered.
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

/** Fields of routePage: the route and the shell's own probes' state. */
interface RoutePageOptions {
  readonly route: Route;
  readonly corpus: WorkshopCorpus;
  readonly auth: AuthState;
  readonly language: LanguageController;
  readonly theme: ThemeController;
  readonly layers: SharedLayersSource;
  readonly editorSession: ModelEditorSessionPort;
  readonly reviewSource: PullRequestsSource;
  readonly reviewVerdicts: VerdictsPort;
}

/** The Discover kinds of the route set: the public pages without the shell's own. */
type DiscoverKind = Exclude<Route["kind"], "formalism" | "review" | "not-found" | "workshop" | "editor" | "preferences">;

/** Fields of discoverPage: the Discover kind and the assembled corpus. */
interface DiscoverPageOptions {
  readonly kind: DiscoverKind;
  readonly corpus: WorkshopCorpus;
}

/** The Discover page of one kind: the public pages render the corpus. */
function discoverPage(options: DiscoverPageOptions): ReactElement {
  const { kind, corpus } = options;
  switch (kind) {
    case "landing":
      return <LandingPage corpus={corpus} />;
    case "hierarchy":
      return <HierarchyPage corpus={corpus} />;
    case "formalisms":
      return <FormalismsPage corpus={corpus} />;
    case "filiation":
      return <FiliationPage corpusCount={corpus.inventory.counts.layers} />;
    case "tutorial":
      return <TutorialPage corpus={corpus} />;
    case "views":
      return <ViewsPage corpus={corpus} />;
    case "install":
      return <InstallPage corpusCount={corpus.inventory.counts.layers} extensionVersion={__EXTENSION_VERSION__} />;
    default: {
      // Exhaustiveness guard over the closed Discover-kind set.
      const exhaustive: never = kind;
      throw new Error(`unknown Discover route kind: ${String(exhaustive)}`);
    }
  }
}

/** The page of one route: the closed route set renders exactly one page each. */
function routePage(options: RoutePageOptions): ReactElement {
  const { route, corpus, auth, language, theme, layers, editorSession, reviewSource, reviewVerdicts } = options;
  if (route.kind === "formalism") {
    return <FormalismsPage corpus={corpus} layer={route.layer} />;
  }
  if (route.kind === "review") {
    return <ReviewPage auth={auth} source={reviewSource} verdicts={reviewVerdicts} />;
  }
  if (route.kind === "preferences") {
    return <PreferencesPage auth={auth} language={language} theme={theme} />;
  }
  if (route.kind === "workshop") {
    return <WorkshopPage auth={auth} corpus={corpus} layers={layers} />;
  }
  if (route.kind === "editor") {
    return <EditorPage auth={auth} corpus={corpus} session={editorSession} />;
  }
  if (route.kind === "not-found") {
    return <NotFoundPage />;
  }
  return discoverPage({ kind: route.kind, corpus });
}

/** The shell body: health probe, theme, route and page content. */
function AppShell(props: AppShellProps): ReactElement {
  const toasts = useToastService();
  const [health, setHealth] = useState<HealthStatus | undefined>(undefined);
  const [auth, setAuth] = useState<AuthState>({ kind: "loading" });
  const { t } = useAppTranslation();
  const [corpus, setCorpus] = useState<WorkshopCorpus | null>(null);
  useEffect(() => {
    let cancelled = false;
    void assembleWorkshopCorpus().then(
      (assembled) => {
        if (!cancelled) {
          setCorpus(assembled);
        }
      },
      (error: unknown) => {
        // The corpus failure is logged as a structured event with the
        // cause preserved; the shell keeps its honest loading state.
        logEvent({ level: "ERROR", event: "corpus.assemble.failed", fields: { cause: String(error) } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);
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
        {route.kind === "not-found" ? (
          // The emergency page never waits on a fetch: it renders as soon
          // as the shell mounts, even when the corpus load failed.
          <NotFoundPage />
        ) : health === undefined || corpus === null ? (
          <LoadingState />
        ) : (
          <Suspense fallback={<LoadingState />}>
            {routePage({ route, corpus, auth, language: props.language, theme: props.theme, layers: props.layers, editorSession: props.editorSession, reviewSource: props.reviewSource, reviewVerdicts: props.reviewVerdicts })}
          </Suspense>
        )}
      </PageShell>
    </div>
  );
}
