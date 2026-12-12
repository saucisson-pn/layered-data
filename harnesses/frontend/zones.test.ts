import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { matchRoute, menuEntryOf, pathname } from "../../src/models/route.ts";
import { DISCOVER_ENTRIES, WORKSHOP_ENTRIES, ZONE_GROUPS, zoneOf } from "../../src/models/zones.ts";
import type { Zone } from "../../src/models/zones.ts";

// The zones harness (item 46, ADR-0110): the zone model is pure and
// pinned here - one route, one zone, the navigation groups covering
// every menu entry exactly once - and the editorial register is
// MEASURED over the shipped locale files: the visitor areas (the
// landing and the Discover pages) never speak engineering jargon, in
// either tongue; the workshop areas may. The register's banned list
// is data in this harness: extending it is a test change, never a
// silence.

/** Flattens one locale resource into dotted keys mapped to their values. */
function flatten(resource: Record<string, unknown>, prefix = ""): Map<string, string> {
  const flat = new Map<string, string>();
  for (const [segment, value] of Object.entries(resource)) {
    const key = prefix === "" ? segment : `${prefix}.${segment}`;
    if (typeof value === "string") {
      flat.set(key, value);
    } else {
      for (const [nested, text] of flatten(value as Record<string, unknown>, key)) {
        flat.set(nested, text);
      }
    }
  }
  return flat;
}

/** The visitor areas' key prefixes: the landing and the Discover pages. */
const VISITOR_PREFIXES = ["landing.", "hierarchy.", "formalisms.", "filiation.", "tutorial.", "views.", "graph.", "menu."] as const;

/**
 * The register's banned list (ADR-0110): engineering words the visitor
 * areas never use. The install page is the stated exception - it
 * exists to be technical, its code blocks are artifacts, its prose
 * owns its own honesty.
 */
const BANNED_JARGON = ["npm", "API", "JSON", "TypeScript", "SQL", "HTTP", "endpoint", "schema", "bundle", "CLI", "git", "token", "server", "regex", "compiler", "parser"] as const;

void describe("the zone model (item 46, ADR-0110)", () => {
  void it("derives one zone for every route - one route, one zone", () => {
    const expected: ReadonlyArray<[string, Zone]> = [
      ["/", "landing"],
      ["/hierarchy", "discover"],
      ["/formalisms", "discover"],
      ["/formalism/dag", "discover"],
      ["/filiation", "discover"],
      ["/tutorial", "discover"],
      ["/views", "discover"],
      ["/install", "discover"],
      ["/workshop", "workshop"],
      ["/editor", "workshop"],
      ["/review", "workshop"],
      ["/preferences", "workshop"],
    ];
    for (const [path, zone] of expected) {
      const route = matchRoute(pathname(path));
      assert.equal(zoneOf({ route }), zone, `the ${path} route must belong to the ${zone} zone`);
    }
    // NotFound belongs to no zone: it is the shell's own answer, any
    // zone can land on it - zoneOf exhaustiveness pins it compile-time.
    assert.equal(matchRoute(pathname("/nowhere")).kind, "not-found");
  });

  void it("covers every menu entry exactly once across the zone groups", () => {
    const grouped = ZONE_GROUPS.flatMap((group) => group.entries);
    assert.equal(grouped.length, new Set(grouped).size, "a menu entry appears in at most one zone group");
    const allEntries = [...DISCOVER_ENTRIES, ...WORKSHOP_ENTRIES];
    for (const entry of allEntries) {
      assert.ok(grouped.includes(entry), `the ${entry} entry must belong to a zone group`);
    }
    // The groups are the two navigable zones; the landing has no group.
    assert.deepEqual(ZONE_GROUPS.map((group) => group.zone), ["discover", "workshop"]);
  });

  void it("keeps the preferences page out of the menu - it is the account's page", () => {
    const route = matchRoute(pathname("/preferences"));
    assert.equal(route.kind, "preferences");
    assert.equal(menuEntryOf(route), null, "no menu entry is active on the preferences page");
  });
});

void describe("the visitor register (item 46, ADR-0110)", () => {
  void it("keeps engineering jargon out of the visitor areas, in both tongues", () => {
    const failures: string[] = [];
    for (const locale of ["en", "fr"] as const) {
      const resource = JSON.parse(readFileSync(`src/public/locales/${locale}/translation.json`, "utf8")) as Record<string, unknown>;
      const entries = flatten(resource);
      for (const [key, text] of entries) {
        if (!VISITOR_PREFIXES.some((prefix) => key.startsWith(prefix))) {
          continue;
        }
        for (const word of BANNED_JARGON) {
          if (text.toLowerCase().includes(word.toLowerCase())) {
            failures.push(`${locale} ${key} carries "${word}": ${text}`);
          }
        }
      }
    }
    assert.deepEqual(failures, [], "the visitor areas never speak engineering jargon");
  });

  void it("labels the zone groups and the account menu in both tongues", () => {
    for (const locale of ["en", "fr"] as const) {
      const resource = JSON.parse(readFileSync(`src/public/locales/${locale}/translation.json`, "utf8")) as Record<string, unknown>;
      const entries = flatten(resource);
      for (const key of ["menu.zone.discover", "menu.zone.workshop", "auth.panel.preferences", "preferences.title", "preferences.language", "preferences.theme", "preferences.sign-in-required"]) {
        assert.ok(entries.has(key), `the ${locale} locale must carry ${key}`);
      }
    }
  });
});

void describe("the shared header and the common error pages (item 46)", () => {
  void it("renders the zone navigation - two labeled navs, the account menu", () => {
    const shell = readFileSync("src/presentation/PageShell.tsx", "utf8");
    // Two zone navs, each labeled with a literal t() call.
    assert.match(shell, /zoneLabelOf\(\{ zone: group\.zone, t \}\)/);
    assert.match(shell, /t\("menu\.zone\.discover"\)/);
    assert.match(shell, /t\("menu\.zone\.workshop"\)/);
    // The account menu: the preferences link beside the sign-out.
    const panel = readFileSync("src/presentation/AuthPanel.tsx", "utf8");
    assert.match(panel, /href="\/preferences" data-testid="auth-preferences"/);
  });

  void it("holds the common error shape: the 404 and the fallback, one recovery action each", () => {
    const notFound = readFileSync("src/presentation/pages/NotFoundPage.tsx", "utf8");
    const fallback = readFileSync("src/presentation/ErrorFallback.tsx", "utf8");
    for (const source of [notFound, fallback]) {
      assert.match(source, /error-page/, "the common error shape's class");
      assert.match(source, /data-error-code=/, "the code in a data attribute");
      assert.match(source, /<h1>/, "the heading");
    }
    // Exactly one recovery action each: the 404 links home, the fallback reloads.
    assert.match(notFound, /href="\/"/);
    assert.doesNotMatch(notFound, /onClick/);
    assert.match(fallback, /onClick=\{reloadPage\}/);
    assert.doesNotMatch(fallback, /<a /);
  });

  void it("wires the preferences route through the shell with the language controller", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    assert.match(app, /route\.kind === "preferences"\)\s*\{\s*return <PreferencesPage auth=\{auth\} language=\{language\} theme=\{theme\} \/>/);
    const composition = readFileSync("src/main.tsx", "utf8");
    assert.match(composition, /createLanguageController\(\{/);
    assert.match(composition, /language=\{language\}/);
  });
});
