// The display-function grammar and its evaluator (rebuild item 52,
// original #288; ADR-0112). The kernel keeps the `__fn` dictionary as
// DATA (a parameter list and one code line); THIS module is the
// resolver the kernel names: a closed arithmetic grammar - numeric
// literals, the declared parameters, the four operators, parentheses,
// unary minus - evaluated by a total recursive-descent parser. A
// syntax error, a division by zero, a non-finite result, an
// unresolved parameter: each is a typed REFUSAL, data on the
// drawing's verdict channel, never a throw (the chain is total)
// and never a silent default. The '[[ code ]]' line is a single
// unbounded corpus line, so the descent carries its own depth
// budget: a chained '-' or nested '(' past the bound is a syntax
// refusal like any other, never a host stack overflow. There is
// no eval, no host call, no loop: the code line is data from a
// corpus, and data does not get to be code.

/** The recursion bound of the descent: past it, the parser refuses
 * (a syntax refusal at the offending token) instead of overflowing
 * the host call stack - the chain is total, never a throw. */
const MAX_PARSE_DEPTH = 100;

/** One declared parameter of the function, bound to a number. */
export type DisplayBindings = Readonly<Record<string, number>>;

/** The typed refusals of the total evaluator (ADR-0112): data, never a throw. */
export type DisplayFunctionRefusal =
  | { readonly kind: "unresolved-param"; readonly param: string }
  | { readonly kind: "syntax"; readonly at: number }
  | { readonly kind: "division" }
  | { readonly kind: "overflow" };

/** The resolution of one display function: a number, or a stated refusal. */
export type DisplayFunctionResolution =
  | { readonly value: number }
  | { readonly refused: DisplayFunctionRefusal };

/** One token of the code line. */
interface CodeToken {
  readonly kind: "number" | "param" | "+" | "-" | "*" | "/" | "(" | ")";
  readonly text: string;
  readonly at: number;
}

/** The whitespace the tokenizer skips between tokens. */
const WHITESPACE: RegExp = /\s/;

/** The first character of a numeric literal, and of its continuation. */
const NUMBER_START: RegExp = /[0-9.]/;
const NUMBER_CHARACTER: RegExp = /[0-9.]/;

/** The first character of a parameter name, and of its continuation. */
const PARAM_START: RegExp = /[A-Za-z_]/;
const PARAM_CHARACTER: RegExp = /[A-Za-z0-9_]/;

/** The operator characters, each mapped to its token kind - the
 * grammar's whole operator alphabet as a closed set. */
const OPERATOR_KINDS: ReadonlyMap<string, "+" | "-" | "*" | "/" | "(" | ")"> = new Map([
  ["+", "+"],
  ["-", "-"],
  ["*", "*"],
  ["/", "/"],
  ["(", "("],
  [")", ")"],
]);

/** Scans the run of characters accepted by the pattern, from `at`. */
function scanRunOf(options: { readonly code: string; readonly at: number; readonly pattern: RegExp }): number {
  let end = options.at;
  while (end < options.code.length && options.pattern.test(options.code.charAt(end))) {
    end += 1;
  }
  return end;
}

/** Tokenizes one code line - the grammar's whole alphabet. An
 * unknown character is a syntax refusal at its offset, never a throw. */
function codeTokensOf(code: string): { tokens: CodeToken[]; refusedAt: number | null } {
  const tokens: CodeToken[] = [];
  let index = 0;
  while (index < code.length) {
    const character = code.charAt(index);
    if (WHITESPACE.test(character)) {
      index += 1;
      continue;
    }
    const at = index;
    if (NUMBER_START.test(character)) {
      const end = scanRunOf({ code, at: index, pattern: NUMBER_CHARACTER });
      tokens.push({ kind: "number", text: code.slice(index, end), at });
      index = end;
      continue;
    }
    if (PARAM_START.test(character)) {
      const end = scanRunOf({ code, at: index, pattern: PARAM_CHARACTER });
      tokens.push({ kind: "param", text: code.slice(index, end), at });
      index = end;
      continue;
    }
    const kind = OPERATOR_KINDS.get(character);
    if (kind !== undefined) {
      tokens.push({ kind, text: character, at });
      index += 1;
      continue;
    }
    return { tokens, refusedAt: at };
  }
  return { tokens, refusedAt: null };
}

/** The parser's cursor over the tokens, carrying the declared bindings
 * and the current recursion depth (the descent's bound: MAX_PARSE_DEPTH). */
interface ParserState {
  readonly code: string;
  readonly tokens: readonly CodeToken[];
  readonly bindings: ReadonlyMap<string, number>;
  position: number;
  depth: number;
}

/** Reads the next token, null at the end. */
function peek(state: ParserState): CodeToken | null {
  return state.tokens[state.position] ?? null;
}

/** The refusal of a syntax problem at a token (or the line's end). */
function syntaxRefusalOf(state: ParserState): DisplayFunctionRefusal {
  const token = peek(state);
  return { kind: "syntax", at: token?.at ?? state.code.length };
}

/** expression := term (('+' | '-') term)* */
function parseExpression(state: ParserState): { value: number } | { refused: DisplayFunctionRefusal } {
  let left = parseTerm(state);
  if ("refused" in left) {
    return left;
  }
  while (true) {
    const token = peek(state);
    if (token === null || (token.kind !== "+" && token.kind !== "-")) {
      return left;
    }
    state.position += 1;
    const right = parseTerm(state);
    if ("refused" in right) {
      return right;
    }
    const value: number = token.kind === "+" ? left.value + right.value : left.value - right.value;
    if (!Number.isFinite(value)) {
      return { refused: { kind: "overflow" } };
    }
    left = { value };
  }
}

/** term := factor (('*' | '/') factor)* */
function parseTerm(state: ParserState): { value: number } | { refused: DisplayFunctionRefusal } {
  let left = parseFactor(state);
  if ("refused" in left) {
    return left;
  }
  while (true) {
    const token = peek(state);
    if (token === null || (token.kind !== "*" && token.kind !== "/")) {
      return left;
    }
    state.position += 1;
    const right = parseFactor(state);
    if ("refused" in right) {
      return right;
    }
    if (token.kind === "/" && right.value === 0) {
      return { refused: { kind: "division" } };
    }
    const value: number = token.kind === "/" ? left.value / right.value : left.value * right.value;
    if (!Number.isFinite(value)) {
      return { refused: { kind: "overflow" } };
    }
    left = { value };
  }
}

/** factor := number | param | '(' expression ')' | '-' factor.
 * The descent is BOUNDED: the '[[ code ]]' line is a single
 * unbounded corpus line, so every recursion level counts against
 * MAX_PARSE_DEPTH - past the bound the line refuses (a syntax
 * refusal at the offending token) instead of overflowing the host
 * call stack. The chain is total: never a throw. */
function parseFactor(state: ParserState): { value: number } | { refused: DisplayFunctionRefusal } {
  if (state.depth >= MAX_PARSE_DEPTH) {
    return { refused: syntaxRefusalOf(state) };
  }
  state.depth += 1;
  const result = factorOf(state);
  state.depth -= 1;
  return result;
}

/** One factor, once the depth bound has admitted the level. */
function factorOf(state: ParserState): { value: number } | { refused: DisplayFunctionRefusal } {
  const token = peek(state);
  if (token === null) {
    return { refused: syntaxRefusalOf(state) };
  }
  if (token.kind === "-") {
    state.position += 1;
    const inner = parseFactor(state);
    if ("refused" in inner) {
      return inner;
    }
    return { value: -inner.value };
  }
  if (token.kind === "number") {
    state.position += 1;
    const value = Number(token.text);
    // A grammar-valid literal past the finite numbers (a 400-digit
    // literal) is an overflow, not a syntax error (ADR-0112).
    if (!Number.isFinite(value)) {
      return { refused: { kind: "overflow" } };
    }
    return { value };
  }
  if (token.kind === "param") {
    state.position += 1;
    // The declaration is the contract: the code may cite only what
    // the function declared, and the declaration is what the caller
    // bound. A citation outside the declaration is a syntax refusal
    // at the citation's offset.
    const bound = state.bindings.get(token.text);
    if (bound === undefined) {
      return { refused: { kind: "syntax", at: token.at } };
    }
    return { value: bound };
  }
  if (token.kind === "(") {
    return parenthesizedFactorOf(state);
  }
  return { refused: syntaxRefusalOf(state) };
}

/** The parenthesized factor: '(' expression ')' - one more nesting
 * level of the bounded descent. */
function parenthesizedFactorOf(state: ParserState): { value: number } | { refused: DisplayFunctionRefusal } {
  state.position += 1;
  const inner = parseExpression(state);
  if ("refused" in inner) {
    return inner;
  }
  const closing = peek(state);
  if (closing === null || closing.kind !== ")") {
    return { refused: syntaxRefusalOf(state) };
  }
  state.position += 1;
  return inner;
}

/** Fields of resolveDisplayFunction. */
export interface ResolveDisplayFunctionOptions {
  /** The function's declared parameter names, as the parser compiled them. */
  readonly params: readonly string[];
  /** The function's one code line, as the parser compiled it. */
  readonly code: string;
  /** The parameter bindings: the drawn node's own fields. */
  readonly bindings: DisplayBindings;
}

/**
 * Resolves one display function against its bindings (ADR-0112): the
 * closed grammar, the declared parameters, the total evaluation. A
 * parameter outside the bindings, a bad syntax, a division by zero,
 * a non-finite result - each is a typed refusal, data, never a
 * throw. A parameter the function declares but the caller did not
 * bind is unresolved with its name; a parameter the CODE cites but
 * the declaration did not name is a syntax refusal (the declaration
 * is the contract).
 */
export function resolveDisplayFunction(options: ResolveDisplayFunctionOptions): DisplayFunctionResolution {
  const { tokens, refusedAt } = codeTokensOf(options.code);
  if (refusedAt !== null) {
    return { refused: { kind: "syntax", at: refusedAt } };
  }
  // Bind the declaration first: an unbound declared parameter is
  // unresolved by name.
  const declared = new Map<string, number>();
  for (const param of options.params) {
    const bound = options.bindings[param];
    if (bound === undefined || !Number.isFinite(bound)) {
      return { refused: { kind: "unresolved-param", param } };
    }
    declared.set(param, bound);
  }
  const state: ParserState = { code: options.code, tokens, bindings: declared, position: 0, depth: 0 };
  const result = parseExpression(state);
  if ("refused" in result) {
    return result;
  }
  if (state.position < tokens.length) {
    return { refused: syntaxRefusalOf(state) };
  }
  return { value: result.value };
}
