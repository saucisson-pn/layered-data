// The .ld language: completion.
//
// Completion is a read service, never a parallel analysis: it reuses
// the written shapes (acts, references, paths) and the assembled
// space's keys, and it never throws - a half-written line is the
// normal input, not an error. The editor feeds it the document text
// and the cursor; the answer is plain data.
//
// Four contexts, detected on the text before the cursor:
//   - `@...` - a reference: layer names after `@`, path segments after
//     `@layer/...` (read from the space's keys at that address);
//   - `refines` / `then` - layer names again;
//   - `expect ...` - the keys of the current layer at the typed path;
//   - anywhere else - the acts of the current block (the `layer` act
//     at the margin, the member acts and the special keys deeper).

import { asLayerName, asLayerPath, type LayerName, type LayerPath } from "../identifiers.ts";
import { SPECIAL_KEYS, NOTE_KEY_PREFIX, GUARD_KEY_PREFIX } from "../specialKeys.ts";

/** The read service completion needs from the assembled space: its
 * keys at an address. A narrow structural contract - the space kernel
 * (item 13) satisfies it, and so does any test double. */
export interface CompletionSpace {
  keys: ({ layer, path }: { layer: LayerName; path: LayerPath }) => string[];
}

/** The kind of a suggestion: a written act, a layer name, a path key. */
export type CompletionKind = "act" | "layer" | "key";

/** One completion suggestion. */
export interface CompletionSuggestion {
  label: string;
  kind: CompletionKind;
  detail: string;
}

/** The request: the edited source, the cursor, the assembled space
 * (null degrades to acts and layer names), and the layer names in
 * scope - the kernel's plus the layers the edited source itself
 * declares. */
export interface CompletionRequest {
  source: string;
  /** 1-based line of the cursor. */
  line: number;
  /** 0-based character offset of the cursor within the line. */
  character: number;
  space: CompletionSpace | null;
  layerNames: readonly LayerName[];
}

/** The act written at the margin of the page. */
const LAYER_ACTS: readonly string[] = ["layer"];
/** The acts written inside a block. */
const BLOCK_ACTS: readonly string[] = ["extend", "override", "abstract", "bind", "check", "expect"];

/** The internal key prefixes of the compilation (`__note:key`,
 * `__when:key`) are never proposed as completions: only designed
 * members are visible. */
const visibleKeys = ({ keys }: { keys: readonly string[] }): string[] =>
  keys.filter((key) => !key.startsWith(NOTE_KEY_PREFIX) && !key.startsWith(GUARD_KEY_PREFIX));

/** Layer declarations are read by a line scan, not by the parser: the
 * cursor usually sits on a half-written line the parser would refuse,
 * and completion stays total on exactly those texts. */
const LAYER_DECLARATION = /^layer\s+([A-Za-z0-9_.-]+)/;

const layerDeclarations = ({ source }: { source: string }): { name: string; line: number }[] => {
  const declarations: { name: string; line: number }[] = [];
  source.split("\n").forEach((text, index) => {
    const match = LAYER_DECLARATION.exec(text);
    if (match !== null) declarations.push({ name: match[1] ?? "", line: index + 1 });
  });
  return declarations;
};

/** The layer whose block contains the given line, from the edited
 * source - the `expect` paths read inside it. */
const layerAtLine = ({ source, line }: { source: string; line: number }): string | null => {
  let found: string | null = null;
  for (const declaration of layerDeclarations({ source })) {
    if (declaration.line <= line) found = declaration.name;
    else break;
  }
  return found;
};

const startsWith = ({ label, prefix }: { label: string; prefix: string }): boolean =>
  prefix === "" || label.startsWith(prefix);

const suggestionOf = ({ label, kind }: { label: string; kind: CompletionKind }): CompletionSuggestion => ({
  label,
  kind,
  detail: kind,
});

/** Complete the .ld source at the cursor. Total: every text, every
 * cursor, plain data out. */
export function completeLanguage({
  source,
  line,
  character,
  space,
  layerNames,
}: CompletionRequest): CompletionSuggestion[] {
  const lines = source.split("\n");
  const lineIndex = Math.min(Math.max(line - 1, 0), lines.length - 1);
  const text = lines[lineIndex] ?? "";
  const prefix = text.slice(0, Math.min(Math.max(character, 0), text.length));

  const allLayerNames = [
    ...new Set<LayerName>([
      ...layerNames,
      ...layerDeclarations({ source }).map((entry) => asLayerName(entry.name)),
    ]),
  ];

  // ---- `@...` - a reference: layers, then path segments
  const referenceMatch = /@([A-Za-z0-9_./-]*)$/.exec(prefix);
  if (referenceMatch !== null) {
    const typed = referenceMatch[1] ?? "";
    if (!typed.includes("/")) {
      return allLayerNames
        .filter((name) => startsWith({ label: name, prefix: typed }))
        .map((name) => suggestionOf({ label: name, kind: "layer" }));
    }
    if (space === null) return [];
    const segments = typed.split("/");
    const anchor = segments[0] ?? "";
    const pathPrefix = segments.slice(1, -1);
    const lastSegment = segments[segments.length - 1] ?? "";
    return visibleKeys({
      keys: space.keys({ layer: asLayerName(anchor), path: asLayerPath(pathPrefix) }),
    })
      .filter((key) => startsWith({ label: key, prefix: lastSegment }))
      .map((key) => suggestionOf({ label: key, kind: "key" }));
  }

  // ---- `refines` / `then` - the parents are layer references
  const refinesMatch = /(?:^|\s)(?:refines|then)\s+@?([A-Za-z0-9_.-]*)$/.exec(prefix);
  if (refinesMatch !== null) {
    const typed = refinesMatch[1] ?? "";
    return allLayerNames
      .filter((name) => startsWith({ label: name, prefix: typed }))
      .map((name) => suggestionOf({ label: name, kind: "layer" }));
  }

  // ---- `expect ...` - the keys of the current layer at the typed path
  const expectMatch = /(?:^|\s)expect\s+([A-Za-z0-9_./-]*)$/.exec(prefix);
  if (expectMatch !== null) {
    if (space === null) return [];
    const layer = layerAtLine({ source, line: lineIndex + 1 });
    if (layer === null) return [];
    const typed = expectMatch[1] ?? "";
    const segments = typed.split("/");
    // The last segment is the one being typed - the path prefix is
    // everything before it (an empty last segment means the cursor
    // sits right after a "/").
    const pathPrefix = segments.slice(0, -1);
    const lastSegment = segments[segments.length - 1] ?? "";
    return visibleKeys({
      keys: space.keys({ layer: asLayerName(layer), path: asLayerPath(pathPrefix) }),
    })
      .filter((key) => startsWith({ label: key, prefix: lastSegment }))
      .map((key) => suggestionOf({ label: key, kind: "key" }));
  }

  // ---- anywhere else - the acts of the current block
  const margin = /^ */.exec(text)?.[0].length ?? 0;
  const word = /[A-Za-z0-9_.-]*$/.exec(prefix)?.[0] ?? "";
  const labels = margin === 0 ? LAYER_ACTS : [...BLOCK_ACTS, ...SPECIAL_KEYS];
  return labels
    .filter((label) => startsWith({ label, prefix: word }))
    .map((label) =>
      suggestionOf({
        label,
        kind:
          BLOCK_ACTS.includes(label) || LAYER_ACTS.includes(label)
            ? ("act" as const)
            : ("key" as const),
      }),
    );
}
