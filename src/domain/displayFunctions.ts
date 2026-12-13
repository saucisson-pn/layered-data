// The display-function grammar and its evaluator (rebuild item 52,
// original #288; ADR-0111). The kernel keeps the `__fn` dictionary as
// DATA (a parameter list and one code line); THIS module is the
// resolver the kernel names: a closed arithmetic grammar - numeric
// literals, the declared parameters, the four operators, parentheses,
// unary minus - evaluated by a total recursive-descent parser. A
// syntax error, a division by zero, an unresolved parameter: each is
// a typed REFUSAL, data on the drawing's verdict channel, never a
// throw (the chain is total) and never a silent default. There is no
// eval, no host call, no loop: the code line is data from a corpus,
// and data does not get to be code.

/** One declared parameter of the function, bound to a number. */
export type DisplayBindings = Readonly<Record<string, number>>;

/** The typed refusals of the total evaluator (ADR-0111): data, never a throw. */
export type DisplayFunctionRefusal =
  | { readonly kind: "unresolved-param"; readonly param: string }
  | { readonly kind: "syntax"; readonly at: number }
  | { readonly kind: "division" };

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

/** Tokenizes one code line - the grammar's whole alphabet. An
 * unknown character is a syntax refusal at its offset, never a throw. */
function codeTokensOf(code: string): { tokens: CodeToken[]; refusedAt: number | null } {
  const tokens: CodeToken[] = [];
  let index = 0;
  while (index < code.length) {
    const character = code[index] ?? "";
    if (/\s/.test(character)) {
      index += 1;
      continue;
    }
    const at = index;
    if (/[0-9.]/.test(character)) {
      let end = index;
      while (end < code.length && /[0-9.]/.test(code[end] ?? "")) {
        end += 1;
      }
      tokens.push({ kind: "number", text: code.slice(index, end), at });
      index = end;
      continue;
    }
    if (/[A-Za-z_]/.test(character)) {
      let end = index;
      while (end < code.length && /[A-Za-z0-9_]/.test(code[end] ?? "")) {
        end += 1;
      }
      tokens.push({ kind: "param", text: code.slice(index, end), at });
      index = end;
      continue;
    }
    if (character === "+" || character === "-" || character === "*" || character === "/" || character === "(" || character === ")") {
      tokens.push({ kind: character, text: character, at });
      index += 1;
      continue;
    }
    return { tokens, refusedAt: at };
  }
  return { tokens, refusedAt: null };
}

/** The parser's cursor over the tokens, carrying the declared bindings. */
interface ParserState {
  readonly code: string;
  readonly tokens: readonly CodeToken[];
  readonly bindings: ReadonlyMap<string, number>;
  position: number;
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
    const value = token.kind === "+" ? left.value + right.value : left.value - right.value;
    if (!Number.isFinite(value)) {
      return { refused: { kind: "division" } };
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
    if (token.kind === "/") {
      if (right.value === 0) {
        return { refused: { kind: "division" } };
      }
      left = { value: left.value / right.value };
      continue;
    }
    left = { value: left.value * right.value };
  }
}

/** factor := number | param | '(' expression ')' | '-' factor */
function parseFactor(state: ParserState): { value: number } | { refused: DisplayFunctionRefusal } {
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
    if (!Number.isFinite(value)) {
      return { refused: { kind: "syntax", at: token.at } };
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
  return { refused: syntaxRefusalOf(state) };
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
 * Resolves one display function against its bindings (ADR-0111): the
 * closed grammar, the declared parameters, the total evaluation. A
 * parameter outside the bindings, a bad syntax, a division by zero -
 * each is a typed refusal, data, never a throw. A parameter the
 * function declares but the caller did not bind is unresolved with
 * its name; a parameter the CODE cites but the declaration did not
 * name is a syntax refusal (the declaration is the contract).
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
  const state: ParserState = { code: options.code, tokens, bindings: declared, position: 0 };
  const result = parseExpression(state);
  if ("refused" in result) {
    return result;
  }
  if (state.position < tokens.length) {
    return { refused: syntaxRefusalOf(state) };
  }
  return { value: result.value };
}
