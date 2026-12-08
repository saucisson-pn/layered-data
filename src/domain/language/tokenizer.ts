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
// structure; a comment becomes DATA (the whole line travels as a
// "note" token), and its margin closes the blocks deeper than it -
// it never opens one; a tabulation is refused (indentation counts in
// spaces); a return to a width never opened is refused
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
  | "str"
  | "id"
  | "num"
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

/** The characters that start an identifier. */
const IDENTIFIER_START = /[A-Za-z_]/;
/** The characters that continue an identifier (the dot joins it: the
 * qualified key of a citation, philo1.think1, is one identifier). */
const IDENTIFIER_BODY = /[A-Za-z0-9_.-]/;
/** The characters that continue a number. */
const NUMBER_BODY = /[0-9.]/;
/** The digits, used for the negative-number form. */
const DIGIT = /[0-9]/;
/** The single-character token kinds. */
const SINGLE_CHARACTER_KINDS = ["@", "=", ",", "/", "[", "]", "(", ")", ">", "<"] as const;

/** Type guard: is this character one of the single-character tokens? */
function isSingleCharacterKind(character: string): character is (typeof SINGLE_CHARACTER_KINDS)[number] {
  return (SINGLE_CHARACTER_KINDS as readonly string[]).includes(character);
}

/** One scanned lexeme: the token (null when the scanner only
 * advanced), the next cursor, or the diagnostic that stops the walk. */
interface ScannedLexeme {
  token: LanguageToken | null;
  next: number;
  diagnostic: MessageFact | null;
}

/** Scan a quoted string: no escapes, the quote closes on the same line. */
const scanString = ({
  body,
  cursor,
  lineNumber,
}: {
  body: string;
  cursor: number;
  lineNumber: number;
}): ScannedLexeme => {
  let end = cursor + 1;
  while (body[end] !== '"') {
    if (body[end] === undefined) {
      return {
        token: null,
        next: cursor,
        diagnostic: fact({ code: "unterminated-string", params: { line: lineNumber } }),
      };
    }
    end++;
  }
  return { token: { kind: "str", text: body.slice(cursor + 1, end), line: lineNumber }, next: end + 1, diagnostic: null };
};

/** Scan a display-function body: [[ ... ]] on ONE line (the blocks
 * live on indentation, a multi-line body would break the layout); the
 * code travels raw, never between quotes. */
const scanCode = ({
  body,
  cursor,
  lineNumber,
}: {
  body: string;
  cursor: number;
  lineNumber: number;
}): ScannedLexeme => {
  const close = body.indexOf("]]", cursor + 2);
  if (close === -1) {
    return {
      token: null,
      next: cursor,
      diagnostic: fact({ code: "unterminated-code", params: { line: lineNumber } }),
    };
  }
  return { token: { kind: "code", text: body.slice(cursor + 2, close), line: lineNumber }, next: close + 2, diagnostic: null };
};

/** Scan the two-character lexemes: the arrow act and the display body. */
const scanTwoCharacter = ({
  body,
  cursor,
  lineNumber,
}: {
  body: string;
  cursor: number;
  lineNumber: number;
}): ScannedLexeme | null => {
  const character = body[cursor] ?? "";
  const following = body[cursor + 1];
  if (character === "-" && following === ">") {
    return { token: { kind: "->", text: "->", line: lineNumber }, next: cursor + 2, diagnostic: null };
  }
  if (character === "[" && following === "[") return scanCode({ body, cursor, lineNumber });
  return null;
};

/** Scan a comparison operator: the two-character forms read as one
 * token. */
const scanComparison = ({
  body,
  cursor,
  lineNumber,
}: {
  body: string;
  cursor: number;
  lineNumber: number;
}): ScannedLexeme | null => {
  const character = body[cursor] ?? "";
  if ((character === ">" || character === "<") && body[cursor + 1] === "=") {
    const kind = character === ">" ? ">=" : "<=";
    return { token: { kind, text: character + "=", line: lineNumber }, next: cursor + 2, diagnostic: null };
  }
  if (character === "!" && body[cursor + 1] === "=") {
    return { token: { kind: "!=", text: "!=", line: lineNumber }, next: cursor + 2, diagnostic: null };
  }
  return null;
};

/** Scan an identifier: the dot joins it, the hyphen too. */
const scanIdentifier = ({
  body,
  cursor,
  lineNumber,
}: {
  body: string;
  cursor: number;
  lineNumber: number;
}): ScannedLexeme => {
  let end = cursor;
  while (end < body.length && IDENTIFIER_BODY.test(body[end] ?? "")) end++;
  return { token: { kind: "id", text: body.slice(cursor, end), line: lineNumber }, next: end, diagnostic: null };
};

/** Scan a number: a minus followed by a digit opens one (relative
 * offsets go below zero); only at the start of a token. */
const scanNumber = ({
  body,
  cursor,
  lineNumber,
}: {
  body: string;
  cursor: number;
  lineNumber: number;
}): ScannedLexeme => {
  let end = body[cursor] === "-" ? cursor + 1 : cursor;
  while (end < body.length && NUMBER_BODY.test(body[end] ?? "")) end++;
  return { token: { kind: "num", text: body.slice(cursor, end), line: lineNumber }, next: end, diagnostic: null };
};

/** Scan one lexeme at the cursor. */
const scanLexeme = ({
  body,
  cursor,
  lineNumber,
}: {
  body: string;
  cursor: number;
  lineNumber: number;
}): ScannedLexeme => {
  const character = body[cursor] ?? "";
  if (character === '"') return scanString({ body, cursor, lineNumber });
  const twoCharacter = scanTwoCharacter({ body, cursor, lineNumber });
  if (twoCharacter !== null) return twoCharacter;
  const comparison = scanComparison({ body, cursor, lineNumber });
  if (comparison !== null) return comparison;
  if (isSingleCharacterKind(character)) {
    return { token: { kind: character, text: character, line: lineNumber }, next: cursor + 1, diagnostic: null };
  }
  if (IDENTIFIER_START.test(character)) return scanIdentifier({ body, cursor, lineNumber });
  if (DIGIT.test(character) || (character === "-" && DIGIT.test(body[cursor + 1] ?? ""))) {
    return scanNumber({ body, cursor, lineNumber });
  }
  return {
    token: null,
    next: cursor,
    diagnostic: fact({ code: "unexpected-character", params: { line: lineNumber, character } }),
  };
};

/** Scan the body of one structural line, lexeme by lexeme. */
const scanBody = ({
  body,
  lineNumber,
  tokens,
}: {
  body: string;
  lineNumber: number;
  tokens: LanguageToken[];
}): MessageFact | null => {
  let cursor = 0;
  while (cursor < body.length) {
    const character = body[cursor] ?? "";
    if (character === " " || character === "\t") {
      cursor++;
      continue;
    }
    // A trailing comment is dropped: only a line that STARTS as a
    // comment travels as a note.
    if (character === "/" && body[cursor + 1] === "/") break;
    if (character === "{" || character === "}") {
      return fact({ code: "brace-in-source", params: { line: lineNumber } });
    }
    const scanned = scanLexeme({ body, cursor, lineNumber });
    if (scanned.diagnostic !== null) return scanned.diagnostic;
    if (scanned.token !== null) tokens.push(scanned.token);
    cursor = scanned.next;
  }
  return null;
};

/** The top of the open block stack: index 0 is the page. */
const topMargin = ({ margins }: { margins: number[] }): number => margins[margins.length - 1] ?? 0;

/** Close the blocks deeper than the given margin, emitting their
 * synthetic "}". */
const closeDeeperBlocks = ({
  margins,
  tokens,
  margin,
  lineNumber,
}: {
  margins: number[];
  tokens: LanguageToken[];
  margin: number;
  lineNumber: number;
}): void => {
  while (margins.length > 1 && topMargin({ margins }) > margin) {
    margins.pop();
    tokens.push({ kind: "}", text: "}", line: lineNumber });
  }
};

/** The layout verdict of one raw line: skip (comment or empty), a
 * body to scan, or the diagnostic that stops the walk. */
type LineLayout =
  | { kind: "skip" }
  | { kind: "body"; body: string }
  | { kind: "diagnostic"; diagnostic: MessageFact };

/** Lay out one raw line: compute its margin, close or open the blocks,
 * park or hatch the held notes. */
const layoutLine = ({
  rawLine,
  lineNumber,
  margins,
  heldNotes,
  tokens,
}: {
  rawLine: string;
  lineNumber: number;
  margins: number[];
  heldNotes: LanguageToken[];
  tokens: LanguageToken[];
}): LineLayout => {
  let margin = 0;
  while (margin < rawLine.length && rawLine[margin] === " ") margin++;
  if (rawLine[margin] === "\t") {
    return { kind: "diagnostic", diagnostic: fact({ code: "tab-in-indentation", params: { line: lineNumber } }) };
  }
  const body = rawLine.slice(margin);
  // ---- a comment line is data, not structure: its margin closes the
  // blocks deeper than it, without ever opening its own.
  if (body.startsWith("//")) {
    closeDeeperBlocks({ margins, tokens, margin, lineNumber });
    const note: LanguageToken = { kind: "note", text: rawLine, line: lineNumber };
    if (margin > topMargin({ margins })) heldNotes.push(note);
    else tokens.push(note);
    return { kind: "skip" };
  }
  // ---- an empty line is transparent to the structure
  if (body === "") return { kind: "skip" };
  // ---- the margin of a structural line opens or closes blocks
  if (margin > topMargin({ margins })) {
    margins.push(margin);
    tokens.push({ kind: "{", text: "{", line: lineNumber });
  }
  // The held notes hatch at the current level: inside the announced
  // block when it opened, beside the act that follows otherwise.
  tokens.push(...heldNotes);
  heldNotes.length = 0;
  if (margin < topMargin({ margins })) {
    closeDeeperBlocks({ margins, tokens, margin, lineNumber });
    if (topMargin({ margins }) !== margin) {
      return {
        kind: "diagnostic",
        diagnostic: fact({ code: "inconsistent-indentation", params: { line: lineNumber, margin } }),
      };
    }
  }
  return { kind: "body", body };
};

/** Tokenize a .ld source. Total: layout and lexical errors come back
 * as the diagnostic of the verdict, never as an exception. */
export function tokenizeLanguage({ source }: { source: string }): TokenizedLanguage {
  const tokens: LanguageToken[] = [];
  // The stack of the open block margins; index 0 is the page.
  const margins: number[] = [0];
  // Notes deeper than any open block wait here for the block they
  // announce.
  const heldNotes: LanguageToken[] = [];
  const lines = source.split("\n");
  for (const [lineIndex, rawLineWithReturn] of lines.entries()) {
    const lineNumber = lineIndex + 1;
    const rawLine = rawLineWithReturn.endsWith("\r") ? rawLineWithReturn.slice(0, -1) : rawLineWithReturn;
    const layout = layoutLine({ rawLine, lineNumber, margins, heldNotes, tokens });
    if (layout.kind === "diagnostic") return { tokens, diagnostic: layout.diagnostic };
    if (layout.kind === "skip") continue;
    const diagnostic = scanBody({ body: layout.body, lineNumber, tokens });
    if (diagnostic !== null) return { tokens, diagnostic };
  }
  // ---- the end of the text: the held notes fall before the closings
  tokens.push(...heldNotes);
  const lastLine = lines.length;
  closeDeeperBlocks({ margins, tokens, margin: -1, lineNumber: lastLine });
  return { tokens, diagnostic: null };
}
