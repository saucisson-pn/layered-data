import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseMarkdownBlocks } from "../../src/models/markdownBlocks.ts";

// Anchor tests of the measured markdown dialect (item 38): the
// tutorial is embedded markdown, and the parser is total - headings,
// paragraphs, lists and fenced code answer as measured blocks, an
// unclosed fence runs to the end, nothing crashes and nothing is
// silently dropped.

void describe("the markdown dialect (item 38)", () => {
  void it("parses headings of every level, paragraphs and lists in document order", () => {
    const blocks = parseMarkdownBlocks({
      source: ["# Title", "", "First paragraph on", "two lines.", "", "- one", "- two", "", "## Section"].join("\n"),
    });
    assert.deepEqual(blocks, [
      { kind: "heading", level: 1, text: "Title" },
      { kind: "paragraph", text: "First paragraph on two lines." },
      { kind: "list", items: ["one", "two"] },
      { kind: "heading", level: 2, text: "Section" },
    ]);
  });

  void it("parses fenced code blocks verbatim, blank lines included", () => {
    const blocks = parseMarkdownBlocks({
      source: ["Intro.", "", "```", "layer graph", "", "  extend node", "```", "", "Outro."].join("\n"),
    });
    assert.deepEqual(blocks, [
      { kind: "paragraph", text: "Intro." },
      { kind: "code", text: "layer graph\n\n  extend node" },
      { kind: "paragraph", text: "Outro." },
    ]);
  });

  void it("runs an unclosed fence to the end instead of dropping the block", () => {
    const blocks = parseMarkdownBlocks({ source: ["```", "layer graph", "  extend node"].join("\n") });
    assert.deepEqual(blocks, [{ kind: "code", text: "layer graph\n  extend node" }]);
  });

  void it("answers no blocks for an empty source, never a crash", () => {
    assert.deepEqual(parseMarkdownBlocks({ source: "" }), []);
    assert.deepEqual(parseMarkdownBlocks({ source: "\n\n" }), []);
  });

  void it("keeps a heading-like line inside a paragraph when the space is missing", () => {
    const blocks = parseMarkdownBlocks({ source: "#NoSpace" });
    assert.deepEqual(blocks, [{ kind: "paragraph", text: "#NoSpace" }]);
  });
});
