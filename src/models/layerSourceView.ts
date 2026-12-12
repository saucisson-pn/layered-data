import type { LanguageAct, LanguageLayer, ParsedLanguage } from "../domain/language/parser.ts";

// The flattened DSL source view (item 40, original #224): the model
// that turns one layer's source into structured lines - the raw text
// with its indentation preserved, the comment lines attached to the
// element they document (the note of a layer precedes its
// declaration), and the address every line maps to: the layer head
// and its member heads own their lines, a value line belongs to its
// enclosing member, a note belongs to the element that follows it.
// A click on a targeted line opens that address in the flattened
// formalism - the address is the artifact, the source and the flat
// view are two readings of it.

/** One address of the flattened formalism: a layer and a path. */
export interface SourceTarget {
  readonly layer: string;
  readonly path: readonly string[];
}

/** One structured line of the DSL source view. */
export interface SourceLine {
  /** The 1-based line number, as the parser counts them. */
  readonly number: number;
  /** The raw line, its indentation preserved verbatim. */
  readonly text: string;
  readonly kind: "note" | "code" | "blank";
  /** The address this line maps to, null on a blank line. */
  readonly target: SourceTarget | null;
}

/** Fields of buildSourceLines. */
export interface BuildSourceLinesOptions {
  readonly source: string;
  readonly parsed: ParsedLanguage;
}

/** Collects the line-to-address map of one layer's acts, walking the nested blocks. */
function collectActTargets(options: { layer: string; acts: readonly LanguageAct[]; prefix: readonly string[]; targets: Map<number, SourceTarget> }): void {
  for (const act of options.acts) {
    if (act.kind === "member") {
      const path = [...options.prefix, act.key];
      options.targets.set(act.line, { layer: options.layer, path });
      if (act.block !== null) {
        collectActTargets({ layer: options.layer, acts: act.block, prefix: path, targets: options.targets });
      }
    } else if (act.line !== undefined) {
      // The other acts (expect, check, bind) belong to their
      // enclosing member: the walk's current address already points
      // there, and the line map keeps the member's own entry.
      options.targets.set(act.line, { layer: options.layer, path: options.prefix });
    }
  }
}

/** The line-to-address map of a whole parse: the layer heads and their members. */
function targetsOf(parsed: ParsedLanguage): Map<number, SourceTarget> {
  const targets = new Map<number, SourceTarget>();
  for (const layer of parsed.layers as readonly LanguageLayer[]) {
    targets.set(layer.line, { layer: layer.name, path: [] });
    collectActTargets({ layer: layer.name, acts: layer.acts, prefix: [], targets });
  }
  return targets;
}

/**
 * Builds the structured source view: every line with its kind (a
 * comment line attaches to the element that follows it, a code line
 * to the member that encloses it, a blank line to nothing) and the
 * address it opens in the flattened formalism. The layer head and
 * the member heads own their own lines; the notes are attached, the
 * indentation preserved verbatim.
 */
export function buildSourceLines(options: BuildSourceLinesOptions): readonly SourceLine[] {
  const targets = targetsOf(options.parsed);
  const rawLines = options.source.split("\n");
  // The code lines resolve backward: a value line belongs to the
  // enclosing member - the last line that owns an address.
  const lines: SourceLine[] = [];
  let enclosing: SourceTarget | null = null;
  for (let index = 0; index < rawLines.length; index += 1) {
    const number = index + 1;
    const text = rawLines[index] ?? "";
    const trimmed = text.trim();
    if (trimmed === "") {
      lines.push({ number, text, kind: "blank", target: null });
      continue;
    }
    const own = targets.get(number);
    if (own !== undefined) {
      enclosing = own;
    }
    if (trimmed.startsWith("//")) {
      // A comment attaches to the element it precedes: the next line
      // that owns an address.
      let following: SourceTarget | null = null;
      for (let ahead = number; ahead <= rawLines.length; ahead += 1) {
        const aheadTarget = targets.get(ahead);
        if (aheadTarget !== undefined) {
          following = aheadTarget;
          break;
        }
      }
      lines.push({ number, text, kind: "note", target: following ?? enclosing });
      continue;
    }
    lines.push({ number, text, kind: "code", target: own ?? enclosing });
  }
  return lines;
}
