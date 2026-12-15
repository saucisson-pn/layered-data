import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App.tsx";
import { ErrorBoundary } from "./presentation/ErrorBoundary.tsx";
import { CONSOLE_SINK, logEvent, setLogSink } from "./infrastructure/logging.ts";
import { createFetchResourceLoader, initI18n } from "./infrastructure/i18n.ts";
import { createHealthClient } from "./infrastructure/api/healthClient.ts";
import { createAuthClient } from "./infrastructure/api/authClient.ts";
import { createPullRequestsSource, createVerdictsClient } from "./infrastructure/api/reviewClient.ts";
import { createSharedLayersClient } from "./infrastructure/api/layersClient.ts";
import { createModelEditorClient } from "./infrastructure/api/modelEditorClient.ts";
import { createI18nSink, createLocalStorageLanguageStore } from "./infrastructure/languageAdapters.ts";
import { createLanguageController } from "./services/language.ts";
import {
  SYSTEM_DARK_QUERY,
  applyResolvedTheme,
  createLocalStorageThemeStore,
  createSystemTheme,
} from "./infrastructure/themeAdapters.ts";
import { parseBaseUrl } from "./models/url.ts";
import { createThemeController } from "./services/theme.ts";
import type { ThemeController } from "./services/theme.ts";
import { createToastService } from "./services/toast.ts";

// Composition root: the only place adapters are constructed and wired,
// including the log rendering (the console sink), the i18n instance
// (initialized before the first render, so no string ever flashes
// untranslated) and the theme controller applying the resolved theme
// on the document root.
setLogSink(CONSOLE_SINK);
const baseUrl = parseBaseUrl(window.location.origin);
initI18n({ loader: createFetchResourceLoader({ baseUrl }) })
  .then((instance) => {
    const container = document.getElementById("root");
    if (container === null) {
      throw new Error("missing #root container");
    }
    const probe = createHealthClient({ baseUrl });
    const authProbe = createAuthClient({ baseUrl });
    const reviewSource = createPullRequestsSource();
    const reviewVerdicts = createVerdictsClient({ baseUrl });
    const layers = createSharedLayersClient({ baseUrl });
    const editorSession = createModelEditorClient({ baseUrl });
    const toasts = createToastService();
    // The language controller of the Preferences page (item 46): the
    // persisted choice applies at boot, before the first render.
    const language = createLanguageController({
      store: createLocalStorageLanguageStore({ storage: window.localStorage }),
      sink: createI18nSink({ instance }),
    });
    const theme: ThemeController = createThemeController({
      store: createLocalStorageThemeStore({ storage: window.localStorage }),
      system: createSystemTheme({ media: window.matchMedia(SYSTEM_DARK_QUERY) }),
      onResolved: (resolved) => {
        applyResolvedTheme({ resolved, root: document.documentElement });
        logEvent({ level: "DEBUG", event: "theme.applied", fields: { resolved } });
      },
    });
    createRoot(container).render(
      <StrictMode>
        <ErrorBoundary>
          <App probe={probe} authProbe={authProbe} reviewSource={reviewSource} reviewVerdicts={reviewVerdicts} layers={layers} editorSession={editorSession} language={language} theme={theme} toasts={toasts} />
        </ErrorBoundary>
      </StrictMode>,
    );
  })
  .catch((error: unknown) => {
    logEvent({ level: "ERROR", event: "i18n.init.failed", fields: { cause: String(error) } });
    throw error;
  });
