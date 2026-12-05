import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_THEME_CHOICE,
  RESOLVED_THEMES,
  THEME_CHOICES,
  isThemeChoice,
  resolveTheme,
} from "../../src/models/theme.ts";
import type { ResolvedTheme, ThemeChoice } from "../../src/models/theme.ts";
import { createThemeController } from "../../src/services/theme.ts";
import type { SystemTheme, ThemePreferenceStore } from "../../src/services/theme.ts";

// Anchor tests of the theme domain and application layers (issue 09):
// each assertion fails if the guarded behavior regresses.

/** In-memory ThemePreferenceStore test double. */
function makeStore(initial: unknown): ThemePreferenceStore & { written: ThemeChoice[] } {
  const written: ThemeChoice[] = [];
  let current: unknown = initial;
  return {
    written,
    readChoice: () => current,
    writeChoice: (choice: ThemeChoice) => {
      written.push(choice);
      current = choice;
    },
  };
}

/** In-memory SystemTheme test double with a manual trigger. */
function makeSystem(dark: boolean): SystemTheme & { setDark: (next: boolean) => void } {
  let currentDark = dark;
  const listeners: (() => void)[] = [];
  return {
    setDark: (next: boolean) => {
      currentDark = next;
      for (const listener of listeners) listener();
    },
    isDark: () => currentDark,
    subscribe: (onChange: () => void) => {
      listeners.push(onChange);
      return () => {
        const index = listeners.indexOf(onChange);
        if (index >= 0) listeners.splice(index, 1);
      };
    },
  };
}

void describe("theme domain model", () => {
  void it("accepts exactly the closed set of choices", () => {
    for (const choice of THEME_CHOICES) assert.equal(isThemeChoice(choice), true);
    assert.equal(isThemeChoice("nord"), false);
    assert.equal(isThemeChoice(""), false);
    assert.equal(isThemeChoice(null), false);
    assert.equal(isThemeChoice(42), false);
  });

  void it("resolves explicit choices regardless of the system preference", () => {
    assert.equal(resolveTheme({ choice: "light", systemDark: true }), "light");
    assert.equal(resolveTheme({ choice: "dark", systemDark: false }), "dark");
  });

  void it("resolves the system choice through the system preference", () => {
    assert.equal(resolveTheme({ choice: "system", systemDark: true }), "dark");
    assert.equal(resolveTheme({ choice: "system", systemDark: false }), "light");
  });

  void it("property: every choice resolves to a member of the closed resolved set", () => {
    for (const choice of THEME_CHOICES) {
      for (const systemDark of [false, true]) {
        const resolved = resolveTheme({ choice, systemDark });
        assert.ok(RESOLVED_THEMES.includes(resolved), `unexpected resolved theme: ${resolved}`);
      }
    }
  });

  void it("defaults to the system choice", () => {
    assert.equal(DEFAULT_THEME_CHOICE, "system");
  });
});

void describe("createThemeController", () => {
  void it("falls back to the default choice on an invalid persisted value", () => {
    const applied: ResolvedTheme[] = [];
    const controller = createThemeController({
      store: makeStore("nord"),
      system: makeSystem(true),
      onResolved: (resolved) => applied.push(resolved),
    });
    assert.equal(controller.getChoice(), DEFAULT_THEME_CHOICE);
    assert.equal(controller.getResolved(), "dark");
    assert.deepEqual(applied, ["dark"]);
  });

  void it("honours a valid persisted choice over the system preference", () => {
    const controller = createThemeController({
      store: makeStore("light"),
      system: makeSystem(true),
      onResolved: () => undefined,
    });
    assert.equal(controller.getChoice(), "light");
    assert.equal(controller.getResolved(), "light");
  });

  void it("persists an explicit choice and applies the resolved theme", () => {
    const store = makeStore(null);
    const applied: ResolvedTheme[] = [];
    const controller = createThemeController({
      store,
      system: makeSystem(false),
      onResolved: (resolved) => applied.push(resolved),
    });
    controller.setChoice("dark");
    assert.deepEqual(store.written, ["dark"]);
    assert.equal(controller.getResolved(), "dark");
    assert.deepEqual(applied, ["light", "dark"]);
  });

  void it("re-resolves on a system change only when the choice is system", () => {
    const system = makeSystem(false);
    const applied: ResolvedTheme[] = [];
    const controller = createThemeController({
      store: makeStore("system"),
      system,
      onResolved: (resolved) => applied.push(resolved),
    });
    system.setDark(true);
    assert.equal(controller.getResolved(), "dark");
    assert.deepEqual(applied, ["light", "dark"]);
    controller.setChoice("light");
    system.setDark(false);
    assert.equal(controller.getResolved(), "light");
    assert.deepEqual(applied, ["light", "dark", "light"]);
  });

  void it("notifies subscribers on every effective change", () => {
    const events: Array<{ resolved: ResolvedTheme; choice: ThemeChoice }> = [];
    const controller = createThemeController({
      store: makeStore(null),
      system: makeSystem(false),
      onResolved: () => undefined,
    });
    const unsubscribe = controller.subscribe((resolved, choice) => events.push({ resolved, choice }));
    controller.setChoice("dark");
    unsubscribe();
    controller.setChoice("light");
    assert.deepEqual(events, [{ resolved: "dark", choice: "dark" }]);
  });
});
