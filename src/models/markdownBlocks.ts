// The measured markdown dialect of the embedded editorial pages
// (item 38: the tutorial is embedded markdown, original #224's file
// over an inline component tutorial). The dialect is deliberately
// small and measured: ATX headings, blank-line paragraphs, hyphen
// lists and fenced code blocks - everything else is prose. The
// parser is pure and total: any input answers blocks, never a
// crash, and the page renders exactly what the parser measured.

/** One block of the measured dialect. */
export type MarkdownBlock =
  | { readonly kind: "heading"; readonly level: number; readonly text: string }
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "list"; readonly items: readonly string[] }
  | { readonly kind: "code"; readonly text: string };

/** The fence that opens and closes a code block. */
const CODE_FENCE = "```";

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
    const heading = /^(#{1,4}) (.*)$/.exec(line);
    if (heading !== null) {
      flushParagraph();
      flushList();
      const text = heading[2]?.trim() ?? "";
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text });
      continue;
    }
    if (line.startsWith("- ")) {
      flushParagraph();
      list.push(line.slice(2).trim());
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
