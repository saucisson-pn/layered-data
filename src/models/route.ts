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

/** The routes of the app shell (item 38 extends the closed set; item 46 adds the preferences page of the account). */
export type Route =
  | { readonly kind: "landing" }
  | { readonly kind: "hierarchy" }
  | { readonly kind: "formalisms" }
  | { readonly kind: "formalism"; readonly layer: string }
  | { readonly kind: "filiation" }
  | { readonly kind: "tutorial" }
  | { readonly kind: "views" }
  | { readonly kind: "install" }
  | { readonly kind: "workshop" }
  | { readonly kind: "editor" }
  | { readonly kind: "review" }
  | { readonly kind: "preferences" }
  | { readonly kind: "not-found" };

/** A URL pathname, produced by the pathname validator only. */
export type Pathname = string & { readonly __pathname: "Pathname" };

/** The path prefix of the single formalism page. */
const FORMALISM_PATH_PREFIX = "/formalism/";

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
  if (path === "/") {
    return { kind: "landing" };
  }
  if (path === "/review") {
    return { kind: "review" };
  }
  if (path === "/hierarchy") {
    return { kind: "hierarchy" };
  }
  if (path === "/formalisms") {
    return { kind: "formalisms" };
  }
  if (path === "/filiation") {
    return { kind: "filiation" };
  }
  if (path === "/tutorial") {
    return { kind: "tutorial" };
  }
  if (path === "/views") {
    return { kind: "views" };
  }
  if (path === "/install") {
    return { kind: "install" };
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
      return { kind: "formalism", layer };
    }
  }
  if (path === "/preferences") {
    return { kind: "preferences" };
  }
  return { kind: "not-found" };
}

/**
 * The one active menu entry of a route (item 38): the six public
 * pages carry their own entry, a formalism address highlights the
 * Formalisms entry, and the landing, the review panel, the
 * preferences page and NotFound carry none - no entry is active
 * outside the public pages.
 */
export function menuEntryOf(route: Route): MenuEntry | null {
  switch (route.kind) {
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
    case "landing":
    case "review":
    case "preferences":
    case "not-found":
      return null;
  }
}
