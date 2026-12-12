import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { describe, it } from "node:test";

// Anchor tests of the accessibility surface (item 42): the audits the
// browser runs late (axe-core, Lighthouse - CI's headless runs carry
// them) start from markup that is already right, and the parts that
// are plain source facts are asserted HERE, off the real sources:
// every button carries an explicit type, every role="button" impostor
// is focusable, the landmarks and the skip link exist, the live
// regions exist, and the keyboard handlers of the editor canvas are
// wired. This is the audit's static half; the dynamic half (the
// real tab order, the real screen-reader run) is the e2e suite's.

/** Reads every .tsx source of the presentation tree. */
function presentationSources(): ReadonlyArray<{ readonly path: string; readonly source: string }> {
  const files: { path: string; source: string }[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory)) {
      const path = `${directory}/${entry}`;
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (path.endsWith(".tsx")) {
        files.push({ path, source: readFileSync(path, "utf8") });
      }
    }
  };
  walk("src/presentation");
  return files;
}

/** One JSX opening tag: the tag name and its full attribute text. */
interface OpeningTag {
  readonly name: string;
  readonly attributes: string;
  readonly path: string;
}

/** Extracts every JSX opening tag of one source (multiline tags included). */
function openingTagsOf(source: string, path: string): OpeningTag[] {
  const tags: OpeningTag[] = [];
  for (const match of source.matchAll(/<([A-Za-z][A-Za-z0-9]*)\b((?:[^<>])*?)(?:\/>|>)/g)) {
    const name = match[1];
    const attributes = match[2] ?? "";
    if (name !== undefined) {
      tags.push({ name, attributes, path });
    }
  }
  return tags;
}

void describe("the accessibility surface of the sources (item 42)", () => {
  const sources = presentationSources();
  const tags = sources.flatMap((file) => openingTagsOf(file.source, file.path));

  void it("gives every button an explicit type - a bare button is an implicit submit", () => {
    const bare = tags.filter((tag) => tag.name === "button" && !/type=/.test(tag.attributes));
    assert.deepEqual(
      bare.map((tag) => tag.path),
      [],
      "every button must carry an explicit type",
    );
  });

  void it("makes every role=\"button\" impostor focusable - a role without tabIndex is a trap", () => {
    const impostors = tags.filter(
      (tag) => tag.name !== "button" && tag.name !== "a" && /role="button"/.test(tag.attributes),
    );
    assert.ok(impostors.length >= 2, "expected the canvas elements and arcs to be role=\"button\" impostors");
    const trapped = impostors.filter((tag) => !/tabIndex=/.test(tag.attributes));
    assert.deepEqual(trapped, [], "every role=\"button\" element must carry tabIndex");
  });

  void it("labels every element the icon-only rule covers: no aria-label-less impostor on the canvas", () => {
    const impostors = tags.filter(
      (tag) => tag.name !== "button" && tag.name !== "a" && /role="button"/.test(tag.attributes),
    );
    const unlabeled = impostors.filter((tag) => !/aria-label=/.test(tag.attributes));
    assert.deepEqual(unlabeled, [], "every role=\"button\" element must carry an aria-label");
  });

  void it("carries the shell landmarks, the skip link and the current-page marker", () => {
    const shell = readFileSync("src/presentation/PageShell.tsx", "utf8");
    // The skip link is the first focusable element and targets the main landmark.
    const shellTags = openingTagsOf(shell, "PageShell.tsx");
    const skip = shellTags.find((tag) => /skip-link/.test(tag.attributes));
    assert.ok(skip !== undefined, "expected the skip link");
    assert.match(skip.attributes, /href=\{`#\$\{MAIN_CONTENT_ID\}`\}/, "the skip link must target the shared main-content constant");
    const main = shellTags.find((tag) => tag.name === "main");
    assert.ok(main !== undefined, "expected the main landmark");
    assert.match(main.attributes, /id=\{MAIN_CONTENT_ID\}/, "the main landmark must carry the shared constant as its id");
    assert.match(shell, /const MAIN_CONTENT_ID = "main-content"/, "the skip target must be one named constant, not two inline strings");
    // The landmarks of the shell: header, nav (labeled), main, footer.
    for (const landmark of ["header", "nav", "main", "footer"]) {
      assert.ok(shellTags.some((tag) => tag.name === landmark), `expected the <${landmark}> landmark`);
    }
    // The zone navs of item 46 are labeled through the zone label
    // helper - literal t() calls inside, so the i18n gate sees them.
    assert.match(shell, /aria-label=\{zoneLabelOf\(\{ zone: group\.zone, t \}\)\}/, "every zone nav must be labeled");
    assert.match(shell, /t\("menu\.zone\.discover"\)/);
    assert.match(shell, /t\("menu\.zone\.workshop"\)/);
    assert.match(shell, /aria-current=\{props\.activeMenuEntry === entry \? "page" : undefined\}/, "the current page must be marked");
  });

  void it("announces through live regions: the editor's polite region and the toasts' roles", () => {
    const editor = readFileSync("src/presentation/pages/EditorPage.tsx", "utf8");
    assert.match(editor, /aria-live="polite"/, "the editor live region must be polite");
    assert.match(editor, /role="status"/);
    const toasts = readFileSync("src/presentation/toast.tsx", "utf8");
    assert.match(toasts, /role=\{toast\.variant === "error" \? "alert" : "status"\}/, "the error toast must be an alert, the rest status");
    assert.match(toasts, /aria-label=\{t\("toast\.dismiss"\)\}/, "the dismiss button must be labeled");
  });

  void it("wires the keyboard path of the editor canvas: placement, wiring, arrows, arcs, Escape", () => {
    const canvas = readFileSync("src/presentation/editor/EditorCanvas.tsx", "utf8");
    // The elements move under the arrow keys and wire under Enter.
    assert.match(canvas, /KEYBOARD_MOVES\[event\.key\][\s\S]*?moveElement\(\{ state: props\.canvas, id: element\.id/, "the focused element must answer the arrow keys");
    assert.match(canvas, /pickElement\(element\.id\)/, "the focused element must wire the connector under Enter or Space");
    // The arcs are focusable and selectable from the keyboard.
    assert.match(canvas, /className="editor__arc-hitbox"[\s\S]{0,200}tabIndex=\{0\}/, "the arc hitbox must be focusable");
    // The canvas answers Escape (cancel) and Enter (the midpoint waypoint).
    assert.match(canvas, /event\.key === "Escape"/);
    assert.match(canvas, /arcMidpointOf\(\{ state: props\.canvas, arcId: props\.selectedArc \}\)/);
  });
});
