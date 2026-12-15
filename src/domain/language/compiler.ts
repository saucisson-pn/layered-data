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
import { NOTE_KEY_PREFIX, GUARD_KEY_PREFIX } from "../specialKeys.ts";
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
    ? new LayerReference({ layer: asLayerName(value.segments[0] ?? ""), major: value.major })
    : new PathReference({
        anchor: asLayerName(value.segments[0] ?? ""),
        path: asLayerPath(value.segments.slice(1)),
        major: value.major,
      });

const makeValue = (value: LanguageValue): RawValue => {
  if (value.kind === "literal") return value.value;
  if (value.kind === "reference") return makeReference(value);
  if (value.kind === "fn") {
    // A display function compiles to DATA: the __fn dictionary
    // travels like any other value; the server parses it but never
    // executes it, only the renderers do, per drawn node. The key is
    // `params` - the reader's contract (asDisplayFunction) and the
    // evaluator's (resolveDisplayFunction) both speak `params`; the
    // proof corpus of item 53 caught an earlier `parameters` here, a
    // key the reader never matched: a written function was silently
    // dropped as a mistyped field. The declaration is the contract.
    return { __fn: { params: [...value.parameters], code: value.code } };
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

/** The margin a written comment is restored at: the block margin plus
 * two spaces (the + 2 of the raw line, already stripped by the
 * tokenizer). */
const NOTE_INDENT = "  ";
/** The line ending every restored comment line carries. */
const LINE_ENDING = "\n";

// A comment becomes DATA: each written line arrives with its raw
// margin, the compilation restores it at the block margin (+ 2), the
// line ending included.
const makeNote = (rawLines: readonly string[]): string[] =>
  rawLines.map((line) => NOTE_INDENT + line + LINE_ENDING);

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

/** The shared emission context: everything the per-act emitters need. */
interface EmitContext {
  output: RawTree;
  layer: LayerName;
  path: LayerPath;
  layerRoot: RawTree;
  declarations: Declaration[];
}

const emitBind = ({ act, context }: { act: Extract<LanguageAct, { kind: "bind" }>; context: EmitContext }): void => {
  if (!isDictionary(context.output.bindings)) context.output.bindings = {};
  // The guard above owns the dictionary shape (docs/rules.md).
  context.output.bindings[act.slot] = makeValue(act.value);
};

const emitCheck = ({ act, context }: { act: Extract<LanguageAct, { kind: "check" }>; context: EmitContext }): void => {
  context.output.checks = [...act.labels];
};

// The definition: a couple lands in the internal check-definitions
// container (the only door into it, never a writable key of the
// language) and the name lands among the check tags - defining a check
// is also posing it. A redefinition overwrites the couple (last write
// wins); the duplicate itself is judged at validation.
const emitCheckDefinition = ({
  act,
  context,
}: {
  act: Extract<LanguageAct, { kind: "check-definition" }>;
  context: EmitContext;
}): void => {
  if (!Array.isArray(context.output.checks)) context.output.checks = [];
  // The guard above owns the array shape; the cast only restates it to
  // the type checker (docs/rules.md).
  (context.output.checks as string[]).push(act.name);
  if (!isDictionary(context.output["check-definitions"])) context.output["check-definitions"] = {};
  const couple: RawTree = { level: act.level };
  if (act.condition !== null) couple.condition = act.condition;
  couple.judgments = act.judgments.map((judgment) => {
    const entry: RawTree = {};
    if (judgment.when !== null) entry.when = judgment.when;
    entry.formula = judgment.formula;
    entry.message = judgment.message;
    return entry;
  });
  // The guard above owns the dictionary shape (docs/rules.md).
  context.output["check-definitions"][act.name] = couple;
};

// The expectation: the address (path/key, slash-joined) is the key of
// the layer's "tests" dictionary, the expected value the value;
// "absent" compiles to null. The contract lives at the root of the
// layer, even written inside a block.
const emitExpect = ({ act, context }: { act: Extract<LanguageAct, { kind: "expect" }>; context: EmitContext }): void => {
  if (!isDictionary(context.layerRoot.tests)) context.layerRoot.tests = {};
  // The guard above owns the dictionary shape (docs/rules.md).
  context.layerRoot.tests[act.path.concat(act.key).join("/")] =
    act.value === null ? null : makeValue(act.value);
};

const emitMember = ({ act, context }: { act: Extract<LanguageAct, { kind: "member" }>; context: EmitContext }): void => {
  context.declarations.push({ layer: context.layer, path: context.path, key: act.key, mode: act.mode });
  if (act.guard !== null) context.output[GUARD_KEY_PREFIX + act.key] = guardToRaw(act.guard);
  if (act.block === null) {
    context.output[act.key] = act.value !== null ? makeValue(act.value) : null;
    return;
  }
  const childNode: RawTree = {};
  if (act.refines !== null) {
    childNode.refines = act.refines.map((reference) =>
      makeReference(reference as LanguageValue & { kind: "reference" }) /* parser guarantees refines entries are references */,
    );
  }
  context.output[act.key] = childNode;
  emit({
    acts: act.block,
    output: childNode,
    layer: context.layer,
    path: [...context.path, asPathSegment(act.key)],
    layerRoot: context.layerRoot,
    declarations: context.declarations,
  });
};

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
  const context: EmitContext = { output, layer, path, layerRoot, declarations };
  for (const act of acts) {
    if (act.notes !== undefined) output[NOTE_KEY_PREFIX + noteKeyOfAct(act)] = makeNote(act.notes);
    // ---- the bind: the slot takes the place of its first act
    if (act.kind === "bind") { emitBind({ act, context }); continue; }
    // ---- the pose: the labels of the node
    if (act.kind === "check") { emitCheck({ act, context }); continue; }
    // ---- the definition of a check
    if (act.kind === "check-definition") { emitCheckDefinition({ act, context }); continue; }
    // ---- the expectation of a test
    if (act.kind === "expect") { emitExpect({ act, context }); continue; }
    // ---- the member: the declaration table first, then the value
    emitMember({ act, context });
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
        makeReference(reference as LanguageValue & { kind: "reference" }) /* parser guarantees refines entries are references */,
      );
    }
    layerTrees[layer.name] = node;
    emit({
      acts: layer.acts,
      output: node,
      layer: layer.name,
      path: [],
      layerRoot: node,
      declarations,
    });
  }
  const expandedTrees = expandCitations({ layerTrees, declarations });
  return { layers: expandedTrees, declarations };
}
