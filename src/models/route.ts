// Domain model of the client-side route (issues 09, 38 and 39): the
// shell routes are a closed set matched purely from the pathname. No
// router library: the matcher is exhaustive on the closed set, and
// the menu entry of a route is derived, never stored twice - one
// active menu entry per route (item 38), the Formalisms entry serving
// both the list and the single formalism page. The Workshop and the
// Editor are two main tabs of their own (item 39, original #216),
// each with its route, never a sub-tab of a page.

/** The menu entries: the Discover set, then the two main work tabs (item 39). */
export type MenuEntry = "hierarchy" | "formalisms" | "filiation" | "tutorial" | "views" | "install" | "workshop" | "editor";

/** Every menu entry, in the menu's stable order. */
export const MENU_ENTRIES: readonly MenuEntry[] = ["hierarchy", "formalisms", "filiation", "tutorial", "views", "install", "workshop", "editor"];

/** The routes of the app shell (item 38 extends the closed set). */
export type Route =
  | { readonly kind: "landing" }
  | { readonly kind: "hierarchy" }
  | { readonly kind: "formalisms" }
  | { readonly kind: "formalism"; readonly layer: LayerName }
  | { readonly kind: "filiation" }
  | { readonly kind: "tutorial" }
  | { readonly kind: "views" }
  | { readonly kind: "install" }
  | { readonly kind: "workshop" }
  | { readonly kind: "editor" }
  | { readonly kind: "review" }
  | { readonly kind: "not-found" };

import { asLayerName } from "../domain/identifiers.ts";
import type { LayerName } from "../domain/identifiers.ts";

/** A URL pathname, produced by the pathname validator only. */
export type Pathname = string & { readonly __pathname: "Pathname" };

/** The path prefix of the single formalism page. */
const FORMALISM_PATH_PREFIX = "/formalism/";

/** The fixed routes of the shell: the closed subset of Route the table owns. */
type FixedRoute = Exclude<Route, { readonly kind: "formalism" } | { readonly kind: "not-found" }>;

/** The fixed paths of the app shell's routes, matched in this order. */
const FIXED_ROUTES: readonly { readonly path: string; readonly route: FixedRoute }[] = [
  { path: "/", route: { kind: "landing" } },
  { path: "/review", route: { kind: "review" } },
  { path: "/hierarchy", route: { kind: "hierarchy" } },
  { path: "/formalisms", route: { kind: "formalisms" } },
  { path: "/filiation", route: { kind: "filiation" } },
  { path: "/tutorial", route: { kind: "tutorial" } },
  { path: "/views", route: { kind: "views" } },
  { path: "/install", route: { kind: "install" } },
];

/** Brands a string starting with "/" as a Pathname. */
export function pathname(value: string): Pathname {
  if (!value.startsWith("/")) {
    throw new Error(`pathname must start with "/": ${value}`);
  }
  return value as Pathname;
}

/**
 * Matches a pathname to its route (item 38): the root is the landing
 * page, /review is the authenticated review panel (issue 21), the six
 * public pages of the Discover set have their own path, and
 * /formalism/<name> opens one formalism - the address is the
 * artifact. A bare /formalism or a parameterized path with a slash
 * inside its parameter is not a formalism address; every other path
 * is the NotFound page.
 */
export function matchRoute(path: Pathname): Route {
  const fixed = FIXED_ROUTES.find((entry) => entry.path === path);
  if (fixed !== undefined) {
    return fixed.route;
  }
  if (path === "/workshop") {
    return { kind: "workshop" };
  }
  if (path === "/editor") {
    return { kind: "editor" };
  }
  if (path.startsWith(FORMALISM_PATH_PREFIX)) {
    const layer = path.slice(FORMALISM_PATH_PREFIX.length);
    if (layer !== "" && !layer.includes("/")) {
      // The route parameter is the layer name as the address writes it; branding it here is the parse boundary.
      return { kind: "formalism", layer: asLayerName(layer) };
    }
  }
  return { kind: "not-found" };
}

/** The menu kinds: the Discover set plus the single formalism page. */
type MenuKind = Exclude<Route["kind"], "landing" | "review" | "not-found">;

/** The menu entry of one menu kind: the public pages carry their own entry. */
function menuEntryOfKind(kind: MenuKind): MenuEntry {
  switch (kind) {
    case "hierarchy":
      return "hierarchy";
    case "formalisms":
    case "formalism":
      return "formalisms";
    case "filiation":
      return "filiation";
    case "tutorial":
      return "tutorial";
    case "views":
      return "views";
    case "install":
      return "install";
    case "workshop":
      return "workshop";
    case "editor":
      return "editor";
    default: {
      // Exhaustiveness guard over the closed menu-kind set.
      const exhaustive: never = kind;
      throw new Error(`unknown menu route kind: ${String(exhaustive)}`);
    }
  }
}

/**
 * The one active menu entry of a route (item 38): the six public
 * pages carry their own entry, a formalism address highlights the
 * Formalisms entry, and the landing, the review panel and NotFound
 * carry none - no entry is active outside the public pages.
 */
export function menuEntryOf(route: Route): MenuEntry | null {
  if (route.kind === "landing" || route.kind === "review" || route.kind === "not-found") {
    return null;
  }
  return menuEntryOfKind(route.kind);
}
