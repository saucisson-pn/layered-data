// The .ld language: the compiler.
//
// The compilation produces the exact dictionaries the space kernel
// reads - insertion order preserved (bindings and checks take the
// place of their first act), never a parallel semantics. Where
// written names become domain identifiers, the nominal brands are
// acquired here: this module is the parse boundary of the whole space
// (docs/rules.md, typing rules).

import {
  type LayerName,
  type LayerPath,
  asLayerName,
  asLayerPath,
  asPathSegment,
} from "../identifiers.ts";
import {
  LayerReference,
  PathReference,
  type RawTree,
  type RawValue,
  isDictionary,
} from "../addresses.ts";
import {
  type DeclarationMode,
  type DisplayGuard,
  type LanguageAct,
  type LanguageLayer,
  type LanguageValue,
} from "./parser.ts";
import { expandCitations } from "./citations.ts";

/** One declared act of the language, indexed for the shadow
 * confrontation: (layer, path, key) with its declaration mode. */
export interface Declaration {
  layer: LayerName;
  path: LayerPath;
  key: string;
  mode: DeclarationMode;
}

/** The verdict of the compilation: the layer trees, ready for the
 * space constructor, and the declaration table of the whole
 * compilation (citations included). */
export interface CompiledLanguage {
  layers: Record<string, RawTree>;
  declarations: Declaration[];
}

// ---- written values become kernel values -------------------------------

const makeReference = (
  value: LanguageValue & { kind: "reference" },
): LayerReference | PathReference =>
  value.referenceClass === "LR"
    ? new LayerReference(asLayerName(value.segments[0] ?? ""), value.major)
    : new PathReference(
        asLayerName(value.segments[0] ?? ""),
        asLayerPath(value.segments.slice(1)),
        value.major,
      );

const makeValue = (value: LanguageValue): RawValue => {
  if (value.kind === "literal") return value.value;
  if (value.kind === "reference") return makeReference(value);
  if (value.kind === "fn") {
    // A display function compiles to DATA: the __fn dictionary
    // travels like any other value; the server parses it but never
    // executes it, only the renderers do, per drawn node.
    return { __fn: { params: [...value.params], code: value.code } };
  }
  return value.items.map(makeValue);
};

// A guard compiles to DATA beside the member it qualifies: the
// `__when:key` sibling (the same convention as `__note:key`) - the
// display template itself stays a clean glyph dictionary.
const guardToRaw = (guard: DisplayGuard): RawTree => {
  if (guard.kind === "presence") return { kind: "presence", path: [...guard.path] };
  if (guard.kind === "member") {
    return {
      kind: "member",
      path: [...guard.path],
      values: guard.values.map(makeValue),
    };
  }
  return { kind: "compare", path: [...guard.path], operator: guard.operator, value: makeValue(guard.value) };
};

// A comment becomes DATA: each written line arrives with its raw
// margin, the compilation restores it at the block margin (+ 2), the
// line ending included.
const makeNote = (rawLines: readonly string[]): string[] =>
  rawLines.map((line) => "  " + line + "\n");

// The key a note documents: the slot of a bind, the first label of a
// check, the name of a definition, the member key itself.
const noteKeyOfAct = (act: LanguageAct): string =>
  act.kind === "bind"
    ? act.slot
    : act.kind === "check"
      ? (act.labels[0] ?? "")
      : act.kind === "check-definition"
        ? act.name
        : act.key;

// ---- the emission -------------------------------------------------------

const emit = ({
  acts,
  output,
  layer,
  path,
  layerRoot,
  declarations,
}: {
  acts: readonly LanguageAct[];
  output: RawTree;
  layer: LayerName;
  path: LayerPath;
  layerRoot: RawTree;
  declarations: Declaration[];
}): void => {
  for (const act of acts) {
    if (act.notes !== undefined) output["__note:" + noteKeyOfAct(act)] = makeNote(act.notes);
    // ---- the bind: the slot takes the place of its first act
    if (act.kind === "bind") {
      if (!isDictionary(output.bindings)) output.bindings = {};
      // The guard above owns the dictionary shape; the cast only
      // restates it to the type checker (docs/rules.md).
      (output.bindings as RawTree)[act.slot] = makeValue(act.value);
      continue;
    }
    // ---- the pose: the labels of the node
    if (act.kind === "check") {
      output.checks = [...act.labels];
      continue;
    }
    // ---- the definition: a couple lands in the internal
    // check-definitions container (the only door into it, never a
    // writable key of the language) and the name lands among the
    // check tags - defining a check is also posing it. The container
    // accumulates: the emission never replaces an existing couple
    // (the duplicate rule is judged at validation).
    if (act.kind === "check-definition") {
      if (!Array.isArray(output.checks)) output.checks = [];
      // The guard above owns the array shape; the cast only restates
      // it to the type checker (docs/rules.md).
      (output.checks as string[]).push(act.name);
      if (!isDictionary(output["check-definitions"])) output["check-definitions"] = {};
      const couple: RawTree = { level: act.level };
      if (act.condition !== null) couple.condition = act.condition;
      couple.judgments = act.judgments.map((judgment) => {
        const entry: RawTree = {};
        if (judgment.when !== null) entry.when = judgment.when;
        entry.formula = judgment.formula;
        entry.message = judgment.message;
        return entry;
      });
      // Same guarded-shape restatement as above (docs/rules.md).
      (output["check-definitions"] as RawTree)[act.name] = couple;
      continue;
    }
    // ---- the expectation: the address (path/key, slash-joined) is
    // the key of the layer's "tests" dictionary, the expected value
    // the value; "absent" compiles to null. The contract lives at the
    // root of the layer, even written inside a block.
    if (act.kind === "expect") {
      if (!isDictionary(layerRoot.tests)) layerRoot.tests = {};
      // The guard above owns the dictionary shape; the cast only
      // restates it to the type checker (docs/rules.md).
      (layerRoot.tests as RawTree)[act.path.concat(act.key).join("/")] =
        act.value === null ? null : makeValue(act.value);
      continue;
    }
    // ---- the member: the declaration table first, then the value
    declarations.push({ layer, path, key: act.key, mode: act.mode });
    if (act.guard !== null) output["__when:" + act.key] = guardToRaw(act.guard);
    if (act.block !== null) {
      const childNode: RawTree = {};
      if (act.refines !== null) {
        childNode.refines = act.refines.map((reference) =>
          makeReference(reference as LanguageValue & { kind: "reference" }),
        );
      }
      output[act.key] = childNode;
      emit({
        acts: act.block,
        output: childNode,
        layer,
        path: [...path, asPathSegment(act.key)],
        layerRoot,
        declarations,
      });
    } else {
      output[act.key] = act.value !== null ? makeValue(act.value) : null;
    }
  }
};

/** Compile the written layers into the raw dictionaries of the kernel,
 * then expand the citations. */
export function compileLanguage({ layers }: { layers: readonly LanguageLayer[] }): CompiledLanguage {
  const layerTrees: Record<string, RawTree> = {};
  const declarations: Declaration[] = [];
  for (const layer of layers) {
    const node: RawTree = {};
    // The note of a layer lives under the special key "note", always
    // set - a layer is never mute.
    node.note = ["", ...makeNote(layer.notes ?? [])];
    if (layer.refines !== null) {
      node.refines = layer.refines.map((reference) =>
        makeReference(reference as LanguageValue & { kind: "reference" }),
      );
    }
    layerTrees[layer.name] = node;
    emit({
      acts: layer.acts,
      output: node,
      layer: asLayerName(layer.name),
      path: [],
      layerRoot: node,
      declarations,
    });
  }
  const expandedTrees = expandCitations({ layerTrees, declarations });
  return { layers: expandedTrees, declarations };
}
