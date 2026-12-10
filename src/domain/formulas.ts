// The declarative strate of the checks: the reading language of the
// couples (rebuild plan item 15; original ADR-0105).
//
// A couple's judgment is a closed sentence over the reading machine.
// Quantifiers range over NAMED views (collections - finite domains,
// the evaluation always terminates); terms are slash paths anchored
// on a quantified variable or on the judged address itself (`edges`
// reads at the carrier, `e/arrows` reads at e - the same slash, the
// same reading machine as the rest of the language); and a term in
// proposition position is the EXISTENCE predicate of free logic: a
// term may fail to denote (an abstract slot, a collection the
// closure never reaches) and the sentence says so instead of
// guessing.
//
//   forall e in edges: exists a in e/arrows: a/vertex
//   - nonempty: every edge has a visible arrow pointing a vertex
//
// The fragment is deliberately small: forall / exists (a comma list
// is sugar for nesting), =, !=, not, and, or, =>, parentheses - and
// nothing else. No second-order quantification, no power sets, no
// arithmetic: the checks of the base need none of it, and the
// frontier stays honest (count and reachable are the declared next
// strate; the transitive-closure checks say so in the registry, they
// do not sneak in here).
//
// Everything is pure and measured: the interpreter counts its steps
// (one per member enumerated, one per term resolved) and a budget
// guards the walk - a judgment that overruns is EXHAUSTED, never
// silent. The witnesses are free: a failing universal ships the
// assignment that falsified it - ALL of them - and the message
// template renders it (`{x}` the key, `{x*}` the address tuple).

import { type Address, AddressView, addressesEqual } from "./addresses.ts";
import { type LayerPath, asPathSegment } from "./identifiers.ts";
import { type Space } from "./space.ts";
import { designatedAddress } from "./desugaring.ts";

// ---- the written forms ----------------------------------------------

/** One term: a slash path - a variable (quantified, or the judged
 * address) followed by one key per segment, each read through the
 * reading machine. */
export type Term = { variable: string; segments: string[] };

/** One formula of the first-order fragment. `denotes` is the
 * existence predicate: a term in proposition position. */
export type Formula =
  | { kind: "quantifier"; quantifier: "forall" | "exists"; variable: string; domain: Term; body: Formula }
  | { kind: "binary"; operator: "and" | "or" | "=>"; left: Formula; right: Formula }
  | { kind: "not"; body: Formula }
  | { kind: "equality"; negative: boolean; left: Term; right: Term }
  | { kind: "denotes"; term: Term };

interface FormulaToken {
  text: string;
}

const IDENTIFIER = /[A-Za-z0-9_-]/;
const IDENTIFIER_FULL = new RegExp("^" + IDENTIFIER.source + "+$");

/** The step budget of one judgment evaluation: a walk that overruns is
 * exhausted, never silent. */
const FORMULA_STEP_BUDGET = 200000;

/** The prefix of the canonical variable names (v1, v2, ...) - part
 * of the formula identity the doublon rule reads. */
const CANONICAL_VARIABLE_PREFIX = "v";

/** The `{...}` placeholder of a judgment message template - the one
 * definition of what a placeholder is, reused by the scanner and the
 * renderer. */
const TEMPLATE_PLACEHOLDER = /\{([^{}]*)\}/g;

/** The tokenizer: identifiers (keys, variables - hyphens included)
 * and the eight symbols. An unexpected character is an error - the
 * caller turns it into a verdict, never an exception in the
 * panels. */
function tokenizeFormula(source: string): FormulaToken[] {
  const tokens: FormulaToken[] = [];
  let index = 0;
  while (index < source.length) {
    const character = source[index];
    if (character === undefined) break;
    if (/\s/.test(character)) {
      index++;
      continue;
    }
    const pair = source.slice(index, index + 2);
    if (pair === "=>" || pair === "!=") {
      tokens.push({ text: pair });
      index += 2;
      continue;
    }
    if (
      character === "=" ||
      character === "(" ||
      character === ")" ||
      character === "," ||
      character === ":" ||
      character === "/"
    ) {
      tokens.push({ text: character });
      index++;
      continue;
    }
    if (IDENTIFIER.test(character)) {
      let end = index;
      while (end < source.length && IDENTIFIER.test(source[end] ?? "")) end++;
      tokens.push({ text: source.slice(index, end) });
      index = end;
      continue;
    }
    throw new Error("unexpected character '" + character + "'");
  }
  return tokens;
}

// ---- the parser: linear recursive descent, the same discipline as
// the layer language's ----------------------------------------------

class FormulaParser {
  private readonly tokens: readonly FormulaToken[];
  private position = 0;

  constructor(tokens: readonly FormulaToken[]) {
    this.tokens = tokens;
  }

  private peek(): FormulaToken | undefined {
    return this.tokens[this.position];
  }

  private eat(expected?: string): FormulaToken {
    const token = this.tokens[this.position];
    if (token === undefined || (expected !== undefined && token.text !== expected)) {
      throw new Error("expected '" + (expected ?? "token") + "'");
    }
    this.position++;
    return token;
  }

  parseImplication(): Formula {
    const left = this.parseOr();
    if (this.peek()?.text === "=>") {
      this.eat("=>");
      return { kind: "binary", operator: "=>", left, right: this.parseImplication() };
    }
    return left;
  }

  private parseOr(): Formula {
    let formula = this.parseAnd();
    while (this.peek()?.text === "or") {
      this.eat("or");
      formula = { kind: "binary", operator: "or", left: formula, right: this.parseAnd() };
    }
    return formula;
  }

  private parseAnd(): Formula {
    let formula = this.parseUnary();
    while (this.peek()?.text === "and") {
      this.eat("and");
      formula = { kind: "binary", operator: "and", left: formula, right: this.parseUnary() };
    }
    return formula;
  }

  private parseUnary(): Formula {
    const token = this.peek();
    if (token === undefined) throw new Error("unexpected end");
    if (token.text === "not") {
      this.eat("not");
      return { kind: "not", body: this.parseUnary() };
    }
    if (token.text === "(") {
      this.eat("(");
      const formula = this.parseImplication();
      this.eat(")");
      return formula;
    }
    if (token.text === "forall" || token.text === "exists") return this.parseQuantifier();
    return this.parseAtom();
  }

  // `forall e1, e2 in edges: body` - the comma list is sugar: each
  // variable nests its own quantifier over the same domain. The
  // body extends to the right (the colon's scope): a parenthesis
  // closes it, nothing else does.
  private parseQuantifier(): Formula {
    const quantifier = this.eat().text as "forall" | "exists";
    const variables = [this.eatKey().text];
    while (this.peek()?.text === ",") {
      this.eat(",");
      variables.push(this.eatKey().text);
    }
    this.eat("in");
    const domain = this.parseTerm();
    this.eat(":");
    let body = this.parseImplication();
    for (let index = variables.length - 1; index >= 1; index--) {
      const variable = variables[index];
      if (variable === undefined) continue;
      body = { kind: "quantifier", quantifier, variable, domain, body };
    }
    const first = variables[0];
    if (first === undefined) throw new Error("quantifier without a variable");
    return { kind: "quantifier", quantifier, variable: first, domain, body };
  }

  private parseAtom(): Formula {
    const left = this.parseTerm();
    const operator = this.peek()?.text;
    if (operator === "=" || operator === "!=") {
      this.eat(operator);
      return { kind: "equality", negative: operator === "!=", left, right: this.parseTerm() };
    }
    return { kind: "denotes", term: left };
  }

  parseTerm(): Term {
    const variable = this.eatKey().text;
    const segments: string[] = [];
    while (this.peek()?.text === "/") {
      this.eat("/");
      segments.push(this.eatKey().text);
    }
    return { variable, segments };
  }

  private eatKey(): FormulaToken {
    const token = this.peek();
    if (token === undefined) throw new Error("unexpected end");
    if (!IDENTIFIER_FULL.test(token.text)) {
      throw new Error("expected a name, got '" + token.text + "'");
    }
    this.position++;
    return token;
  }

  /** Whether every token was consumed - a sentence that leaves
   * tokens behind was never a sentence. */
  consumed(): boolean {
    return this.position === this.tokens.length;
  }
}

/** The parse of one written formula: the sentence, or the error
 * that refuses it. The caller turns the error into a verdict. */
export type ParsedFormula = { formula: Formula } | { error: string };

/** Parse one written formula. Total: a syntax error is an error
 * string, never an exception. */
export function tryParseFormula(source: string): ParsedFormula {
  try {
    const parser = new FormulaParser(tokenizeFormula(source));
    const formula = parser.parseImplication();
    if (!parser.consumed()) return { error: "formula: residual tokens" };
    return { formula };
  } catch (error) {
    return { error: "formula: " + (error instanceof Error ? error.message : String(error)) };
  }
}

// ---- the canonical form --------------------------------------------

/** The identity of a formula is SYNTACTIC, up to the renaming of
 * its quantified variables: the renaming numbers them in order of
 * binding (v1, v2, ...), everything else stays as written. Two
 * mathematically equivalent formulas written differently are two
 * different formulas - the doublon rule never searches for a proof,
 * it reads. The root-anchored names are never renamed: they are
 * the definer's vocabulary, the whole point of the identity. */
export function canonicalFormula({ formula }: { formula: Formula }): string {
  const names = new Map<string, string>();
  let counter = 0;
  const nameOf = (variable: string): string => {
    const existing = names.get(variable);
    if (existing !== undefined) return existing;
    counter++;
    const renamed = CANONICAL_VARIABLE_PREFIX + counter;
    names.set(variable, renamed);
    return renamed;
  };
  const term = (value: Term): string => {
    const head = names.has(value.variable) ? (names.get(value.variable) as string) : value.variable;
    return [head, ...value.segments].join("/");
  };
  const walk = (value: Formula): string => {
    switch (value.kind) {
      case "quantifier":
        return (
          value.quantifier +
          " " +
          nameOf(value.variable) +
          " in " +
          term(value.domain) +
          " : (" +
          walk(value.body) +
          ")"
        );
      case "binary":
        return "(" + walk(value.left) + " " + value.operator + " " + walk(value.right) + ")";
      case "not":
        return "not (" + walk(value.body) + ")";
      case "equality":
        return term(value.left) + (value.negative ? " != " : " = ") + term(value.right);
      case "denotes":
        return term(value.term);
      default: {
        const exhaustive: never = value;
        return exhaustive;
      }
    }
  };
  return walk(formula);
}

/** The quantified variables of a sentence, in binding order - the
 * scope of the message templates. */
export function quantifiedVariablesOf({ formula }: { formula: Formula }): string[] {
  const variables: string[] = [];
  const walk = (value: Formula): void => {
    switch (value.kind) {
      case "quantifier":
        if (!variables.includes(value.variable)) variables.push(value.variable);
        walk(value.body);
        return;
      case "binary":
        walk(value.left);
        walk(value.right);
        return;
      case "not":
        walk(value.body);
        return;
      case "equality":
        return;
      case "denotes":
        return;
      default: {
        const exhaustive: never = value;
        return exhaustive;
      }
    }
  };
  walk(formula);
  return variables;
}

// ---- the message templates -----------------------------------------

/** One template of a judgment message: `{term}` renders the
 * member's key, `{term*}` the address tuple. */
export interface TemplateTerm {
  term: Term;
  address: boolean;
}

/** The templates of one message, or null when a brace does not hold
 * a readable term - the pose-time readability judges it, never the
 * execution. */
export function templateTermsOf(message: string): TemplateTerm[] | null {
  const terms: TemplateTerm[] = [];
  // matchAll clones the shared regex internally: the module-level
  // constant never carries a lastIndex between calls.
  for (const match of message.matchAll(TEMPLATE_PLACEHOLDER)) {
    let body = match[1] ?? "";
    let address = false;
    if (body.endsWith("*")) {
      address = true;
      body = body.slice(0, -1);
    }
    try {
      const parser = new FormulaParser(tokenizeFormula(body));
      const term = parser.parseTerm();
      if (!parser.consumed()) return null;
      terms.push({ term, address });
    } catch {
      return null;
    }
  }
  return terms;
}

// ---- the interpreter ------------------------------------------------

/** The measured evaluation of one sentence. `failures` carries one
 * full assignment per falsified judgment - the free witnesses;
 * `steps` is the measured cost (one per member enumerated, one per
 * term resolved); `exhausted` says the budget ran out - the caller
 * records a diagnostic, never a silent pass. */
export interface Evaluation {
  ok: boolean;
  failures: Record<string, AddressView>[];
  steps: number;
  exhausted: boolean;
}

/** The reading of one term: a bound variable, or a key read at the
 * judged address, then one key per segment - the same reading
 * machine the kernel reads with. A term that fails to denote reads
 * null. */
export type TermResolver = (term: Term, assignment: Record<string, AddressView>) => AddressView | null;

/** Build the term resolver of one judged address; the step counter
 * observes every resolution. */
export function makeTermResolver({
  space,
  view,
}: {
  space: Space;
  view: AddressView;
}): { resolve: TermResolver; steps: () => number } {
  let steps = 0;
  const resolve: TermResolver = (term, assignment) => {
    steps++;
    let current: AddressView | null = assignment[term.variable] ?? null;
    if (current === null) {
      const read = space.read({ layer: view.layer, path: view.path, key: term.variable });
      if (read instanceof AddressView) current = read;
      else return null;
    }
    for (const segment of term.segments) {
      steps++;
      const read = space.read({ layer: current.layer, path: current.path, key: segment });
      if (!(read instanceof AddressView)) return null;
      current = read;
    }
    return current;
  };
  return { resolve, steps: () => steps };
}

/** The concrete node a view designates - the checks' own reading:
 * the designated address (the first source of the closure), or the
 * view's own address when nothing is designated. */
function concreteNodeOf({ space, view }: { space: Space; view: AddressView }): Address {
  const designated = designatedAddress({ space, layer: view.layer, path: view.path });
  return designated !== null ? designated : [view.layer, view.path];
}

/** The rendering of an address, the one quoting of the kernel:
 * `layer::path`, the root as `layer::.`. */
function addressRepresentation(address: Address): string {
  return address[0] + "::" + (address[1].join("/") || ".");
}

/** Evaluate one sentence at one address. Pure, measured, bounded:
 * the falsified universals ship EVERY falsifying assignment, an
 * overrunning judgment is exhausted and never judges in silence. */
export function evaluateFormula({
  space,
  view,
  formula,
  budget = FORMULA_STEP_BUDGET,
}: {
  space: Space;
  view: AddressView;
  formula: Formula;
  budget?: number;
}): Evaluation {
  const { resolve, steps: resolverSteps } = makeTermResolver({ space, view });
  let memberSteps = 0;
  let exhausted = false;

  const members = (term: Term, assignment: Record<string, AddressView>): AddressView[] => {
    const domain = resolve(term, assignment);
    if (domain === null) return [];
    const keys = space.keys({ layer: domain.layer, path: domain.path });
    return keys.map(
      (key) => new AddressView({ layer: domain.layer, path: [...domain.path, asPathSegment(key)] as LayerPath }),
    );
  };

  const equal = (left: Term, right: Term, assignment: Record<string, AddressView>): boolean => {
    const first = resolve(left, assignment);
    const second = resolve(right, assignment);
    if (first === null || second === null) return false;
    return addressesEqual({
      first: concreteNodeOf({ space, view: first }),
      second: concreteNodeOf({ space, view: second }),
    });
  };

  interface Outcome {
    ok: boolean;
    failures: Record<string, AddressView>[];
  }

  type Evaluator = (value: Formula, assignment: Record<string, AddressView>) => Outcome;

  const evaluateForall = ({
    value,
    domain,
    assignment,
    evaluate,
  }: {
    value: Extract<Formula, { kind: "quantifier" }>;
    domain: AddressView[];
    assignment: Record<string, AddressView>;
    evaluate: Evaluator;
  }): Outcome => {
    let ok = true;
    const failures: Record<string, AddressView>[] = [];
    for (const member of domain) {
      memberSteps++;
      const inner = evaluate(value.body, { ...assignment, [value.variable]: member });
      if (!inner.ok) {
        ok = false;
        for (const failure of inner.failures) {
          failures.push({ [value.variable]: member, ...failure });
        }
      }
    }
    return { ok, failures };
  };

  const evaluateQuantifier = (
    value: Extract<Formula, { kind: "quantifier" }>,
    assignment: Record<string, AddressView>,
    evaluate: Evaluator,
  ): Outcome => {
    const domain = members(value.domain, assignment);
    if (value.quantifier === "forall") return evaluateForall({ value, domain, assignment, evaluate });
    for (const member of domain) {
      memberSteps++;
      if (evaluate(value.body, { ...assignment, [value.variable]: member }).ok) {
        return { ok: true, failures: [] };
      }
    }
    return { ok: false, failures: [{ ...assignment }] };
  };

  const evaluateBinary = (
    value: Extract<Formula, { kind: "binary" }>,
    assignment: Record<string, AddressView>,
    evaluate: Evaluator,
  ): Outcome => {
    const left = evaluate(value.left, assignment);
    if (value.operator === "and") {
      if (!left.ok) return { ok: false, failures: left.failures };
      const right = evaluate(value.right, assignment);
      return { ok: right.ok, failures: right.failures };
    }
    if (value.operator === "or") {
      if (left.ok) return { ok: true, failures: [] };
      const right = evaluate(value.right, assignment);
      if (right.ok) return { ok: true, failures: [] };
      return { ok: false, failures: [...left.failures, ...right.failures] };
    }
    // implication: a false antecedent satisfies, a true one
    // inherits the consequent's verdict
    if (!left.ok) return { ok: true, failures: [] };
    return evaluate(value.right, assignment);
  };

  const evaluate: Evaluator = (value, assignment) => {
    if (resolverSteps() + memberSteps > budget) {
      exhausted = true;
      return { ok: true, failures: [] };
    }
    switch (value.kind) {
      case "quantifier":
        return evaluateQuantifier(value, assignment, evaluate);
      case "binary":
        return evaluateBinary(value, assignment, evaluate);
      case "not": {
        const inner = evaluate(value.body, assignment);
        return { ok: !inner.ok, failures: inner.failures };
      }
      case "equality": {
        const isEqual = equal(value.left, value.right, assignment);
        return {
          ok: value.negative ? !isEqual : isEqual,
          failures: [{ ...assignment }],
        };
      }
      case "denotes":
        return {
          ok: resolve(value.term, assignment) !== null,
          failures: [{ ...assignment }],
        };
      default: {
        const exhaustive: never = value;
        return exhaustive;
      }
    }
  };

  const outcome = evaluate(formula, {});
  return {
    ok: outcome.ok,
    failures: outcome.failures,
    steps: resolverSteps() + memberSteps,
    exhausted,
  };
}

// ---- the message rendering -----------------------------------------

/** Render a judgment's message on a failing assignment: `{x}` the
 * member's key, `{x*}` the address tuple. A term that fails to
 * denote renders `?` - the witness speaks what it read. */
export function renderJudgmentMessage({
  space,
  view,
  message,
  assignment,
}: {
  space: Space;
  view: AddressView;
  message: string;
  assignment: Record<string, AddressView>;
}): string {
  const { resolve } = makeTermResolver({ space, view });
  return message.replace(TEMPLATE_PLACEHOLDER, (whole: string, body: string): string => {
    let name = body;
    let address = false;
    if (name.endsWith("*")) {
      address = true;
      name = name.slice(0, -1);
    }
    try {
      const parser = new FormulaParser(tokenizeFormula(name));
      const term = parser.parseTerm();
      if (!parser.consumed()) return "?";
      const value = resolve(term, assignment);
      if (value === null) return "?";
      if (address) return addressRepresentation(concreteNodeOf({ space, view: value }));
      return value.path.length ? (value.path[value.path.length - 1] ?? value.layer) : value.layer;
    } catch {
      return whole;
    }
  });
}
