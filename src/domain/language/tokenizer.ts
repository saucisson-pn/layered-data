// The .ld language: the tokenizer.
//
// JSON is not a writing format here: each layer is declared in a
// grammar where inheritance (refines), transparency (defaults,
// extended by `extend`), overriding (`override`) and check tags
// (`check`) are EXPLICIT ACTS - verifiable before any execution. One
// semantics only: the compiler produces the exact dictionaries of the
// kernel, never a parallel semantics.
//
// Blocks live on indentation - no braces, no near-empty lines. Each
// line is analyzed alone: a line deeper than the last structural line
// opens a block (synthetic "{" token), a return to an open margin
// closes it (synthetic "}"). Empty lines stay transparent to the
// structure; a full comment line becomes DATA (the whole line travels
// as a "note" token), and its margin closes the blocks deeper than it -
// a trailing comment after code on the same line is dropped;
// it never opens one; a tabulation in the indentation is refused
// (indentation counts in spaces - a tab inside the line body is plain
// whitespace); a return to a width never opened is refused
// (inconsistent indentation); the end of the text closes everything.
// A brace in the writing is refused: the language lives on
// indentation.
//
// Diagnostics are verdicts, never exceptions (docs/rules.md): the
// tokenizer is total, the first diagnostic stops the walk, and the
// caller renders it.

import { fact, type MessageFact } from "../messages.ts";

/** The token kinds of the language. The `note` kind carries a whole
 * comment line as data; the `code` kind carries the body of a display
 * function (`[[ ... ]]`), the one raw-code slot of the language. */
export type LanguageTokenKind =
  | "string"
  | "id"
  | "number"
  | "@"
  | "/"
  | "["
  | "]"
  | ","
  | "="
  | "->"
  | "("
  | ")"
  | ">"
  | "<"
  | ">="
  | "<="
  | "!="
  | "{"
  | "}"
  | "note"
  | "code";

/** One token: its kind, its text (the raw text for notes and code,
 * the lexeme for the rest), and its 1-based line. */
export interface LanguageToken {
  kind: LanguageTokenKind;
  text: string;
  line: number;
}

/** The verdict of the tokenization: the tokens, or the first
 * diagnostic. A diagnostic means the tokens are partial and the
 * caller stops. */
export interface TokenizedLanguage {
  tokens: LanguageToken[];
  diagnostic: MessageFact | null;
}

/** The synthetic block-open token emitted when a line goes deeper. */
const SYNTHETIC_OPEN: LanguageToken = { kind: "{", text: "{", line: 0 };
/** The synthetic block-close token emitted when a margin closes. */
const SYNTHETIC_CLOSE: LanguageToken = { kind: "}", text: "}", line: 0 };
/** The comment marker: a full line starting with it travels as data,
 * a trailing one is dropped. */
const COMMENT_MARKER = "//";
/** The opener of a display body (`[[ ... ]]`). */
const CODE_OPENER = "[[";
/** The delimiter that closes a display body (`[[ ... ]]`). */
const CODE_DELIMITER = "]]";
/** The two-character arrow operator (`->`). */
const ARROW_OPERATOR = "->";
/** The suffix that turns a comparison into its inclusive form (`>=`, `<=`). */
const INCLUSIVE_SUFFIX = "=";
/** The not-equal operator (`!=`). */
const NOT_EQUAL_OPERATOR = "!=";
/** The string-literal quote. */
const QUOTE = '"';
/** The space, skipped between lexemes. */
const SPACE = " ";
/** The tab, skipped inside a line body (refused in the indentation). */
const TAB = "\t";
/** The minus sign: the negative-number prefix and the arrow's head. */
const MINUS_SIGN = "-";
/** The line separator. */
const LINE_SEPARATOR = "\n";
/** The carriage return of a CRLF line ending, stripped. */
const CARRIAGE_RETURN = "\r";

/** The characters that start an identifier. */
const IDENTIFIER_START = /[A-Za-z_]/;
/** The characters that continue an identifier (the dot joins it: the
 * qualified key of a citation, philo1.think1, is one identifier). */
const IDENTIFIER_BODY = /[A-Za-z0-9_.-]/;
/** The characters that continue a number. */
const NUMBER_BODY = /[0-9.]/;
/** The digits, used for the negative-number form. */
const DIGIT = /[0-9]/;

/** The mutable walk state: tokens, open margins, held notes. */
interface WalkState {
  tokens: LanguageToken[];
  margins: number[];
  heldNotes: LanguageToken[];
}

const topMargin = ({ state }: { state: WalkState }): number => state.margins[state.margins.length - 1] ?? 0;

function closeBlocksDeeperThan({ state, margin, lineNumber }: { state: WalkState; margin: number; lineNumber: number }): void {
  while (state.margins.length > 1 && topMargin({ state }) > margin) {
    state.margins.pop();
    state.tokens.push({ ...SYNTHETIC_CLOSE, line: lineNumber });
  }
}

function handleCommentLine({ state, rawLine, margin, lineNumber }: { state: WalkState; rawLine: string; margin: number; lineNumber: number }): void {
  closeBlocksDeeperThan({ state, margin, lineNumber });
  if (margin > topMargin({ state })) {
    state.heldNotes.push({ kind: "note", text: rawLine, line: lineNumber });
  } else {
    state.tokens.push({ kind: "note", text: rawLine, line: lineNumber });
  }
}

function handleMargin({ state, margin, lineNumber }: { state: WalkState; margin: number; lineNumber: number }): MessageFact | null {
  const top = topMargin({ state });
  if (margin > top) {
    state.margins.push(margin);
    state.tokens.push({ ...SYNTHETIC_OPEN, line: lineNumber });
  }
  state.tokens.push(...state.heldNotes);
  state.heldNotes.length = 0;
  if (margin < topMargin({ state })) {
    closeBlocksDeeperThan({ state, margin, lineNumber });
    if (topMargin({ state }) !== margin) {
      return fact({ code: "inconsistent-indentation", parameters: { line: lineNumber, margin } });
    }
  }
  return null;
}

/** Scan a string literal: returns the end index (position of the
 * closing quote) or -1 when unterminated. */
function findStringEnd({ body, start }: { body: string; start: number }): number {
  let end = start + 1;
  while (body[end] !== QUOTE && body[end] !== undefined) end++;
  return body[end] === QUOTE ? end : -1;
}

function scanStringToken({ body, cursor, lineNumber, out }: { body: string; cursor: number; lineNumber: number; out: LanguageToken[] }): MessageFact | number {
  const end = findStringEnd({ body, start: cursor });
  if (end === -1) return fact({ code: "unterminated-string", parameters: { line: lineNumber } });
  out.push({ kind: "string", text: body.slice(cursor + 1, end), line: lineNumber });
  return end + 1;
}

function scanCodeToken({ body, cursor, lineNumber, out }: { body: string; cursor: number; lineNumber: number; out: LanguageToken[] }): MessageFact | number {
  const bodyStart = cursor + CODE_OPENER.length;
  const close = body.indexOf(CODE_DELIMITER, bodyStart);
  if (close === -1) return fact({ code: "unterminated-code", parameters: { line: lineNumber } });
  out.push({ kind: "code", text: body.slice(bodyStart, close), line: lineNumber });
  return close + CODE_DELIMITER.length;
}

function scanIdentifierToken({ body, cursor, lineNumber, out }: { body: string; cursor: number; lineNumber: number; out: LanguageToken[] }): number {
  let end = cursor;
  while (end < body.length && IDENTIFIER_BODY.test(body[end] ?? "")) end++;
  out.push({ kind: "id", text: body.slice(cursor, end), line: lineNumber });
  return end;
}

function scanNumberToken({ body, cursor, lineNumber, out }: { body: string; cursor: number; lineNumber: number; out: LanguageToken[] }): number {
  let end = body[cursor] === MINUS_SIGN ? cursor + 1 : cursor;
  while (end < body.length && NUMBER_BODY.test(body[end] ?? "")) end++;
  out.push({ kind: "number", text: body.slice(cursor, end), line: lineNumber });
  return end;
}

const SINGLE_CHAR_TOKENS: ReadonlySet<string> = new Set(["@", "=", ",", "/", "[", "]", "(", ")", ">", "<"]);

/** Try to scan one operator or punctuation lexeme at cursor: the
 * two-character operators first, then the single-character set.
 * Returns the next cursor, or null when the character starts no
 * operator. */
function scanOperatorToken({ body, cursor, lineNumber, out }: { body: string; cursor: number; lineNumber: number; out: LanguageToken[] }): number | null {
  const character = body[cursor];
  const next = body[cursor + 1];
  if (character === MINUS_SIGN && next === ">") { out.push({ kind: ARROW_OPERATOR, text: ARROW_OPERATOR, line: lineNumber }); return cursor + ARROW_OPERATOR.length; }
  if ((character === ">" || character === "<") && next === INCLUSIVE_SUFFIX) {
    // The cast is sound: the guard pins character to ">" or "<", so the sum is a valid kind.
    const kind = (character + INCLUSIVE_SUFFIX) as ">=" | "<=";
    out.push({ kind, text: character + INCLUSIVE_SUFFIX, line: lineNumber });
    return cursor + character.length + INCLUSIVE_SUFFIX.length;
  }
  if (character === "!" && next === INCLUSIVE_SUFFIX) { out.push({ kind: NOT_EQUAL_OPERATOR, text: NOT_EQUAL_OPERATOR, line: lineNumber }); return cursor + NOT_EQUAL_OPERATOR.length; }
  if (character !== undefined && SINGLE_CHAR_TOKENS.has(character)) {
    // The cast is sound: SINGLE_CHAR_TOKENS holds only valid LanguageTokenKind literals.
    out.push({ kind: character as LanguageTokenKind, text: character, line: lineNumber });
    return cursor + 1;
  }
  return null;
}

/** Try to scan one lexeme at cursor. Returns the next cursor, or a
 * diagnostic, or null when the character starts no lexeme. */
function scanLexeme({ body, cursor, lineNumber, out }: { body: string; cursor: number; lineNumber: number; out: LanguageToken[] }): MessageFact | number | null {
  const character = body[cursor];
  if (character === undefined) return null;
  if (character === QUOTE) return scanStringToken({ body, cursor, lineNumber, out });
  if (body.startsWith(CODE_OPENER, cursor)) return scanCodeToken({ body, cursor, lineNumber, out });
  const operatorEnd = scanOperatorToken({ body, cursor, lineNumber, out });
  if (operatorEnd !== null) return operatorEnd;
  if (IDENTIFIER_START.test(character)) return scanIdentifierToken({ body, cursor, lineNumber, out });
  if (DIGIT.test(character) || (character === MINUS_SIGN && DIGIT.test(body[cursor + 1] ?? ""))) return scanNumberToken({ body, cursor, lineNumber, out });
  return null;
}

function scanLexemes({ state, body, lineNumber }: { state: WalkState; body: string; lineNumber: number }): MessageFact | null {
  let cursor = 0;
  while (cursor < body.length) {
    const character = body[cursor];
    if (character === undefined) break;
    if (character === SPACE || character === TAB) { cursor++; continue; }
    if (body.startsWith(COMMENT_MARKER, cursor)) break;
    if (character === SYNTHETIC_OPEN.kind || character === SYNTHETIC_CLOSE.kind) return fact({ code: "brace-in-source", parameters: { line: lineNumber } });
    const result = scanLexeme({ body, cursor, lineNumber, out: state.tokens });
    if (result !== null && typeof result === "object") return result;
    if (result === null) return fact({ code: "unexpected-character", parameters: { line: lineNumber, character } });
    cursor = result;
  }
  return null;
}

function handleLine({ state, rawLineWithReturn, lineNumber }: { state: WalkState; rawLineWithReturn: string; lineNumber: number }): MessageFact | null {
  const rawLine = rawLineWithReturn.endsWith(CARRIAGE_RETURN) ? rawLineWithReturn.slice(0, -1) : rawLineWithReturn;
  let margin = 0;
  while (margin < rawLine.length && rawLine[margin] === SPACE) margin++;
  if (rawLine[margin] === TAB) return fact({ code: "tab-in-indentation", parameters: { line: lineNumber } });
  const body = rawLine.slice(margin);
  if (body.startsWith(COMMENT_MARKER)) { handleCommentLine({ state, rawLine, margin, lineNumber }); return null; }
  if (body === "") return null;
  const marginDiagnostic = handleMargin({ state, margin, lineNumber });
  if (marginDiagnostic !== null) return marginDiagnostic;
  return scanLexemes({ state, body, lineNumber });
}

/** Tokenize a .ld source. Total: layout and lexical errors come back
 * as the diagnostic of the verdict, never as an exception. */
export function tokenizeLanguage({ source }: { source: string }): TokenizedLanguage {
  const state: WalkState = { tokens: [], margins: [0], heldNotes: [] };
  const lines = source.split(LINE_SEPARATOR);
  for (const [lineIndex, rawLine] of lines.entries()) {
    const diagnostic = handleLine({ state, rawLineWithReturn: rawLine, lineNumber: lineIndex + 1 });
    if (diagnostic !== null) return { tokens: state.tokens, diagnostic };
  }
  state.tokens.push(...state.heldNotes);
  // A trailing newline makes split() yield a final empty string that is
  // not a real line: the closing braces belong to the last real line.
  const lastLine = Math.max(1, lines.length - (source.endsWith(LINE_SEPARATOR) ? 1 : 0));
  while (state.margins.length > 1) {
    state.margins.pop();
    state.tokens.push({ ...SYNTHETIC_CLOSE, line: lastLine });
  }
  return { tokens: state.tokens, diagnostic: null };
}
