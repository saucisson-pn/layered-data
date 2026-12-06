import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServer } from "vite";
import { resolve } from "node:path";
import type { ViteDevServer } from "vite";
import { THEME_STORAGE_KEY } from "../../src/models/theme.ts";
import type { LogCall } from "../../src/infrastructure/logging.ts";

// Anchor tests of the browser theme adapters (issue 09): the
// storage-unavailable degradation with its pinned WARNING event, the
// system-theme subscription, and the document-root effect. The adapter
// module touches DOM types, so it loads through Vite SSR with a
// structural type (the node tsconfig has no DOM lib - Node cannot run
// .tsx, and DOM-typed imports do not belong to the node program).

/** Structural type of the theme-adapters module. */
interface ThemeAdaptersModule {
  readonly createLocalStorageThemeStore: (options: { readonly storage: KeyValueStorage }) => {
    readChoice(): unknown;
    writeChoice(choice: string): void;
  };
  readonly createSystemTheme: (options: { readonly media: MediaQuery }) => {
    isDark(): boolean;
    subscribe(onChange: () => void): () => void;
  };
  readonly applyResolvedTheme: (options: { readonly resolved: string; readonly root: unknown }) => void;
}

interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface MediaQuery {
  readonly matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

async function loadAdapters(server: ViteDevServer): Promise<ThemeAdaptersModule> {
  return (await server.ssrLoadModule(resolve("src/infrastructure/themeAdapters.ts"))) as unknown as ThemeAdaptersModule;
}

/** A storage that throws on every access (private mode). */
const THROWING_STORAGE: KeyValueStorage = {
  getItem: () => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("denied");
  },
};

/** An in-memory storage for the happy path. */
function createMemoryStorage(): KeyValueStorage & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

/** A controllable fake media query. */
function createFakeMedia(initialMatches: boolean): MediaQuery & { setMatches(value: boolean): void } {
  let matches = initialMatches;
  const listeners = new Set<() => void>();
  return {
    get matches() {
      return matches;
    },
    setMatches(value: boolean) {
      matches = value;
      for (const listener of listeners) listener();
    },
    addEventListener: (_type, listener) => {
      listeners.add(listener);
    },
    removeEventListener: (_type, listener) => {
      listeners.delete(listener);
    },
  };
}

void describe("theme adapters", () => {
  void it("persists and reads back the choice through the storage", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const adapters = await loadAdapters(server);
      const storage = createMemoryStorage();
      const store = adapters.createLocalStorageThemeStore({ storage });
      assert.equal(store.readChoice(), null);
      store.writeChoice("dark");
      assert.equal(storage.data.get(THEME_STORAGE_KEY), "dark");
      assert.equal(store.readChoice(), "dark");
    } finally {
      await server.close();
    }
  });

  void it("degrades to a read-only store with a pinned WARNING when storage throws", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const adapters = await loadAdapters(server);
      // The Vite-loaded adapters share the module graph with a
      // Vite-loaded logging module; set the sink on that instance.
      const logging = (await server.ssrLoadModule(resolve("src/infrastructure/logging.ts"))) as unknown as {
        setLogSink(sink: ((call: LogCall) => void) | undefined): void;
      };
      const events: LogCall[] = [];
      logging.setLogSink((call) => {
        events.push(call);
      });
      try {
        const store = adapters.createLocalStorageThemeStore({ storage: THROWING_STORAGE });
        assert.equal(store.readChoice(), null);
        store.writeChoice("light"); // must not throw
        const warnings = events.filter((call) => call.event === "theme.storage.unavailable");
        assert.equal(warnings.length, 2);
        assert.equal(warnings[0]?.level, "WARNING");
        assert.ok(String(warnings[0]?.fields.cause).includes("denied"));
      } finally {
        logging.setLogSink(undefined);
      }
    } finally {
      await server.close();
    }
  });

  void it("reports the system dark preference and notifies on change, with unsubscribe", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const adapters = await loadAdapters(server);
      const media = createFakeMedia(true);
      const system = adapters.createSystemTheme({ media });
      assert.equal(system.isDark(), true);
      let notified = 0;
      const unsubscribe = system.subscribe(() => {
        notified += 1;
      });
      media.setMatches(false);
      assert.equal(notified, 1);
      assert.equal(system.isDark(), false);
      unsubscribe();
      media.setMatches(true);
      assert.equal(notified, 1);
    } finally {
      await server.close();
    }
  });

  void it("applies the resolved theme on the document root", async () => {
    const server = await createServer({ server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
    try {
      const adapters = await loadAdapters(server);
      const root = { dataset: {} as Record<string, string>, style: {} as Record<string, string> };
      adapters.applyResolvedTheme({ resolved: "dark", root });
      assert.equal(root.dataset.theme, "dark");
      assert.equal(root.style.colorScheme, "dark");
    } finally {
      await server.close();
    }
  });
});
