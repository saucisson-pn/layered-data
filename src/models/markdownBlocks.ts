// The measured markdown dialect of the embedded editorial pages
// (item 38: the tutorial is embedded markdown, original #224's file
// over an inline component tutorial). The dialect is deliberately
// small and measured: ATX headings, blank-line paragraphs, hyphen
// lists and fenced code blocks - everything else is prose. The
// parser is pure and total: any input answers blocks, never a
// crash, and the page renders exactly what the parser measured.

/** The ATX heading levels the dialect measures: one to four hashes. */
export type HeadingLevel = 1 | 2 | 3 | 4;

/** One block of the measured dialect. */
export type MarkdownBlock =
  | { readonly kind: "heading"; readonly level: HeadingLevel; readonly text: string }
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "list"; readonly items: readonly string[] }
  | { readonly kind: "code"; readonly text: string };

/** The fence that opens and closes a code block. */
const CODE_FENCE = "```";

/** The ATX heading rule: one to four hashes, a space, the text. */
const HEADING_PATTERN = /^(#{1,4}) (.*)$/;

/** The fallback heading level when the capture group is absent. */
const DEFAULT_HEADING_LEVEL: HeadingLevel = 1;

/** The hyphen prefix that opens a list item. */
const LIST_ITEM_PREFIX = "- ";

/** Fields of parseMarkdownBlocks. */
export interface ParseMarkdownBlocksOptions {
  readonly source: string;
}

/**
 * Parses the measured dialect: headings (`#` to `####`), paragraphs
 * separated by blank lines, `- ` lists and fenced code blocks. The
 * blocks answer in document order; a fence without its closing
 * partner runs to the end of the source - the parser never fails,
 * the prose is never silently dropped.
 */
export function parseMarkdownBlocks(options: ParseMarkdownBlocksOptions): readonly MarkdownBlock[] {
  const lines = options.source.split("\n");
  const blocks: MarkdownBlock[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let code: string[] | null = null;
  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
      paragraph = [];
    }
  };
  const flushList = (): void => {
    if (list.length > 0) {
      blocks.push({ kind: "list", items: list });
      list = [];
    }
  };
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (code !== null) {
      if (line.startsWith(CODE_FENCE)) {
        blocks.push({ kind: "code", text: code.join("\n") });
        code = null;
      } else {
        code.push(line);
      }
      continue;
    }
    if (line.startsWith(CODE_FENCE)) {
      flushParagraph();
      flushList();
      code = [];
      continue;
    }
    if (line.trim() === "") {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = HEADING_PATTERN.exec(line);
    if (heading !== null) {
      flushParagraph();
      flushList();
      const text = heading[2]?.trim() ?? "";
      // The pattern guarantees one to four hashes, so the length is a HeadingLevel.
      const level = (heading[1]?.length ?? DEFAULT_HEADING_LEVEL) as HeadingLevel;
      blocks.push({ kind: "heading", level, text });
      continue;
    }
    if (line.startsWith(LIST_ITEM_PREFIX)) {
      flushParagraph();
      list.push(line.slice(LIST_ITEM_PREFIX.length).trim());
      continue;
    }
    flushList();
    paragraph.push(line.trim());
  }
  if (code !== null) {
    // An unclosed fence runs to the end - never a dropped block.
    blocks.push({ kind: "code", text: code.join("\n") });
  }
  flushParagraph();
  flushList();
  return blocks;
}
