// The marked notions of the editorial pages (item 40, original
// #230, findings #317, #323 to #325): the prose marks a term with
// ⟪its glossary key⟫ and the edge resolves the key to the localized
// term and its definition - a tooltip that is never truncated (no
// slice, no ellipsis: the finding's fix is the absence of the
// truncation). One name per concept: the mark carries the canonical
// key, never a synonym, and the glossary is the single spelling of
// every term (the coverage property asserts that every mark of both
// tutorial locales resolves to one entry).

import { asGlossaryKey } from "./glossary.ts";
import type { GlossaryKey } from "./glossary.ts";

/** The opening mark of a notion. */
const NOTION_OPEN = "⟪";

/** The closing mark of a notion. */
const NOTION_CLOSE = "⟫";

/** One segment of a prose line: plain text, or a marked notion key -
 * a discriminated union on `kind`, so consumers pattern-match on the
 * declared tag and the checker enforces exhaustiveness. */
export type NotionSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "notion"; readonly key: GlossaryKey };

/** Fields of parseNotionSegments. */
export interface ParseNotionSegmentsOptions {
  readonly text: string;
}

/**
 * Splits one prose string into segments: the plain text and the
 * ⟪key⟫ marks. Total: an unterminated mark runs to the end of the
 * string as plain text - the prose is never silently dropped, and
 * the coverage property test would catch the hole loudly.
 */
export function parseNotionSegments(options: ParseNotionSegmentsOptions): readonly NotionSegment[] {
  const segments: NotionSegment[] = [];
  let cursor = 0;
  while (cursor < options.text.length) {
    const open = options.text.indexOf(NOTION_OPEN, cursor);
    if (open === -1) {
      segments.push({ kind: "text", text: options.text.slice(cursor) });
      break;
    }
    const close = options.text.indexOf(NOTION_CLOSE, open + NOTION_OPEN.length);
    if (close === -1) {
      segments.push({ kind: "text", text: options.text.slice(cursor) });
      break;
    }
    const before = options.text.slice(cursor, open);
    if (before !== "") {
      segments.push({ kind: "text", text: before });
    }
    // The parse boundary: the marked key is branded here, and only here.
    segments.push({ kind: "notion", key: asGlossaryKey(options.text.slice(open + NOTION_OPEN.length, close)) });
    cursor = close + NOTION_CLOSE.length;
  }
  return segments;
}
