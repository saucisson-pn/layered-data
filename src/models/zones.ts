// The site zones (item 46, original ADR-0120, drafted here as
// ADR-0110): LANDING the public entry, DISCOVER the public browsing
// of the corpus, WORKSHOP the authenticated work area. The zone of a
// route is DERIVED from the route model, never stored twice - one
// route, one zone - and the header reads these groups to render the
// zone navigation. This module is pure navigation knowledge: it
// judges routes, it renders nothing.

import type { MenuEntry, Route } from "./route.ts";

/** The three zones of the site (ADR-0110). */
export type Zone = "landing" | "discover" | "workshop";

/** The zone navigation groups, in the header's stable order. */
export interface ZoneGroup {
  /** Only the navigable zones head a group - the landing has no nav group. */
  readonly zone: Exclude<Zone, "landing">;
  /** The group's label key prefix; the label itself is localized copy. */
  readonly entries: readonly MenuEntry[];
}

/** The DISCOVER group: the public browsing pages, including the install help page. */
export const DISCOVER_ENTRIES: readonly MenuEntry[] = ["hierarchy", "formalisms", "filiation", "tutorial", "views", "install"];

/** The WORKSHOP group: the authenticated work tools. */
export const WORKSHOP_ENTRIES: readonly MenuEntry[] = ["workshop", "editor"];

/** The zone navigation groups in the header's stable order. */
export const ZONE_GROUPS: readonly ZoneGroup[] = [
  { zone: "discover", entries: DISCOVER_ENTRIES },
  { zone: "workshop", entries: WORKSHOP_ENTRIES },
];

/** Fields of zoneOf. */
export interface ZoneOfOptions {
  readonly route: Route;
}

/**
 * The zone of one route (ADR-0110): the root page is the landing,
 * the six public pages and the formalism addresses are Discover, the
 * workshop, the editor, the review panel and the preferences page
 * are the Workshop zone. One route, one zone - the caller never
 * guesses.
 */
export function zoneOf(options: ZoneOfOptions): Zone {
  const kind = options.route.kind;
  switch (kind) {
    case "landing":
    case "not-found":
      return "landing";
    case "hierarchy":
    case "formalisms":
    case "formalism":
    case "filiation":
    case "tutorial":
    case "views":
    case "install":
      return "discover";
    case "workshop":
    case "editor":
    case "review":
    case "preferences":
      return "workshop";
    default: {
      // Exhaustiveness guard over the closed route-kind set.
      const exhaustive: never = kind;
      throw new Error(`unknown route kind: ${String(exhaustive)}`);
    }
  }
}
