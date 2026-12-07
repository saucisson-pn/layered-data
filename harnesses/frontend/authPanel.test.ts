import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "node:test";
import { createServer } from "vite";
import type { ViteDevServer } from "vite";
import { initI18n } from "../../src/infrastructure/i18n.ts";
import type { ResourceLoader } from "../../src/infrastructure/i18n.ts";
import { observeAuth } from "../../src/services/auth.ts";
import { AuthProbeError } from "../../src/services/auth.ts";
import type { AuthProbe } from "../../src/services/auth.ts";
import type { AuthState } from "../../src/models/auth.ts";

// Anchor tests of the header login panel (issue 20). Node cannot run
// .tsx directly, so the real AuthPanel component is loaded through
// Vite's SSR transform and rendered statically in each auth state:
// loading renders an empty panel, anonymous renders the localized
// sign-in link to /auth/login, authenticated renders the user name and
// the sign-out link to /auth/logout. The observeAuth service is pinned
// against a fake probe: a validated /auth/me payload becomes the
// authenticated state, a 401 becomes anonymous without an error event.

/** Structural type of the AuthPanel component, loaded through Vite SSR. */
interface AuthPanelPropsShape {
  readonly auth: AuthState;
}

type AuthPanelComponent = (props: AuthPanelPropsShape) => ReactElement;

/** In-memory ResourceLoader serving the real locale files from disk. */
function createDiskResourceLoader(): ResourceLoader {
  return {
    loadResource(options) {
      const path = `src/public${options.path}`;
      return Promise.resolve(JSON.parse(readFileSync(path, "utf8")) as unknown);
    },
  };
}

async function renderPanel(server: ViteDevServer, auth: AuthState): Promise<string> {
  const module = (await server.ssrLoadModule(resolve("src/presentation/AuthPanel.tsx"))) as { AuthPanel: AuthPanelComponent };
  return renderToStaticMarkup(createElement(module.AuthPanel, { auth }));
}

void describe("auth login panel (UI)", () => {
  void it("renders the localized sign-in link when anonymous and the user with sign-out when authenticated", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const instance = await initI18n({ loader: createDiskResourceLoader() });
      const loading = await renderPanel(server, { kind: "loading" });
      assert.match(loading, /data-auth-kind="loading"/);
      assert.doesNotMatch(loading, /auth-sign-in/);

      const anonymous = await renderPanel(server, { kind: "anonymous" });
      assert.match(anonymous, /data-auth-kind="anonymous"/);
      assert.match(anonymous, /href="\/auth\/login"/);
      assert.match(anonymous, /Sign in/);

      const authenticated = await renderPanel(server, { kind: "authenticated", subject: "user-42", name: "Test User" });
      assert.match(authenticated, /data-auth-kind="authenticated"/);
      assert.match(authenticated, /Test User/);
      assert.match(authenticated, /href="\/auth\/logout"/);
      assert.match(authenticated, /Sign out/);

      // The French locale renders the French copy of all three states.
      await instance.changeLanguage("fr");
      const loadingFr = await renderPanel(server, { kind: "loading" });
      assert.match(loadingFr, /data-auth-kind="loading"/);
      const anonymousFr = await renderPanel(server, { kind: "anonymous" });
      assert.match(anonymousFr, /Se connecter/);
      const authenticatedFr = await renderPanel(server, { kind: "authenticated", subject: "user-42", name: "Test User" });
      assert.match(authenticatedFr, /Test User/);
      assert.match(authenticatedFr, /Se déconnecter/);
      await instance.changeLanguage("en");
    } finally {
      await server.close();
    }
  });
});

void describe("observeAuth service", () => {
  void it("maps a validated /auth/me payload to the authenticated state", async () => {
    const probe: AuthProbe = {
      fetchMePayload: () =>
        Promise.resolve({ subject: "user-42", name: "Test User", email: null, via: "session" }),
    };
    const states: AuthState[] = [];
    const cancel = observeAuth({ probe, onState: (state) => states.push(state) });
    await new Promise((resolve) => setTimeout(resolve, 10));
    cancel();
    assert.deepEqual(states, [{ kind: "authenticated", subject: "user-42", name: "Test User" }]);
  });

  void it("maps a 401 to anonymous without a probe error, and other failures to anonymous with one", async () => {
    const unauthorized: AuthProbe = { fetchMePayload: () => Promise.reject(new AuthProbeError("anonymous", { status: 401 })) };
    const states: AuthState[] = [];
    const errors: unknown[] = [];
    observeAuth({ probe: unauthorized, onState: (state) => states.push(state), onProbeError: (error) => errors.push(error) });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(states, [{ kind: "anonymous" }]);
    assert.equal(errors.length, 0);

    const broken: AuthProbe = { fetchMePayload: () => Promise.reject(new AuthProbeError("boom", { status: 500 })) };
    const states2: AuthState[] = [];
    const errors2: unknown[] = [];
    observeAuth({ probe: broken, onState: (state) => states2.push(state), onProbeError: (error) => errors2.push(error) });
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(states2, [{ kind: "anonymous" }]);
    assert.equal(errors2.length, 1);
  });
});
