import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parseLanguage } from "../../src/domain/language/parser.ts";
import { buildSourceLines } from "../../src/models/layerSourceView.ts";
import { parseNotionSegments } from "../../src/models/notions.ts";
import type { NotionSegment } from "../../src/models/notions.ts";
import { asGlossaryKey, GLOSSARY, glossaryEntryOf } from "../../src/models/glossary.ts";

// Anchor tests of the DSL source view and the glossary (item 40,
// original #224, #230, findings #317, #323 to #325): the structured
// lines with their comments attached and their click targets, the
// notion marks, and the coverage property - every mark of both
// tutorial locales resolves to one glossary entry, one name per
// concept, no second spelling of the flagship term.

/** The source fixture of the view tests: a note, a head, nested members. */
const SOURCE = [
  "// the note of the layer - it documents the declaration below",
  "layer graph",
  "  specification",
  "    graph",
  "      abstract node",
  "  places",
  "    p1 = 1",
  "",
  "  bogus line",
].join("\n");

void describe("the DSL source view (item 40)", () => {
  void it("preserves the indentation verbatim and numbers the lines", () => {
    const parsed = parseLanguage({ source: SOURCE });
    assert.deepEqual(parsed.diagnostics, []);
    const lines = buildSourceLines({ source: SOURCE, parsed });
    assert.equal(lines[1]?.text, "layer graph");
    assert.equal(lines[2]?.text, "  specification");
    assert.equal(lines[2]?.number, 3);
    assert.equal(lines[7]?.kind, "blank");
  });

  void it("attaches a comment to the element it precedes", () => {
    const parsed = parseLanguage({ source: SOURCE });
    const lines = buildSourceLines({ source: SOURCE, parsed });
    const note = lines[0];
    assert.equal(note?.kind, "note");
    // The note documents the layer declaration that follows it.
    assert.deepEqual(note?.target, { layer: "graph", path: [] });
  });

  void it("targets the layer head and the member heads with their addresses", () => {
    const parsed = parseLanguage({ source: SOURCE });
    const lines = buildSourceLines({ source: SOURCE, parsed });
    assert.deepEqual(lines[1]?.target, { layer: "graph", path: [] });
    // The specification member: its head line owns its address.
    const specification = lines.find((line) => line.text.trim() === "specification");
    assert.deepEqual(specification?.target, { layer: "graph", path: ["specification"] });
    // The nested member inside the specification block.
    const graphMember = lines.find((line) => line.text.trim() === "graph" && line.number > 3);
    assert.deepEqual(graphMember?.target, { layer: "graph", path: ["specification", "graph"] });
    const nodeMember = lines.find((line) => line.text.trim() === "abstract node");
    assert.deepEqual(nodeMember?.target, { layer: "graph", path: ["specification", "graph", "node"] });
  });

  void it("gives a value line the target of its enclosing member", () => {
    const parsed = parseLanguage({ source: SOURCE });
    const lines = buildSourceLines({ source: SOURCE, parsed });
    const value = lines.find((line) => line.text.trim() === "p1 = 1");
    assert.deepEqual(value?.target, { layer: "graph", path: ["places", "p1"] });
  });

  void it("never crashes on a source the grammar refuses - the lines stay raw", () => {
    const parsed = parseLanguage({ source: "layer\n" });
    assert.ok(parsed.diagnostics.length > 0);
    const lines = buildSourceLines({ source: "layer\n", parsed });
    // The source and its trailing newline: the raw line and the blank.
    assert.equal(lines.length, 2);
    assert.equal(lines[0]?.kind, "code");
    assert.equal(lines[0]?.target, null);
    assert.equal(lines[1]?.kind, "blank");
  });
});

void describe("the marked notions (item 40)", () => {
  void it("splits the prose into plain segments and marked keys", () => {
    assert.deepEqual(parseNotionSegments({ text: "one ⟪layer⟫ per block" }), [{ kind: "text", text: "one " }, { kind: "notion", key: asGlossaryKey("layer") }, { kind: "text", text: " per block" }]);
    assert.deepEqual(parseNotionSegments({ text: "no mark at all" }), [{ kind: "text", text: "no mark at all" }]);
    // An unterminated mark runs to the end as plain text - the prose is never dropped.
    assert.deepEqual(parseNotionSegments({ text: "a ⟪layer per block" }), [{ kind: "text", text: "a ⟪layer per block" }]);
    assert.deepEqual(parseNotionSegments({ text: "⟪layer⟫" }), [{ kind: "notion", key: asGlossaryKey("layer") }]);
  });

  void it("property: every mark of both tutorial locales resolves to one glossary entry (finding #323)", () => {
    const files = ["src/presentation/pages/tutorial.en.md", "src/presentation/pages/tutorial.fr.md"];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      const segments = parseNotionSegments({ text });
      const marks = segments.filter((segment): segment is Extract<NotionSegment, { kind: "notion" }> => segment.kind === "notion");
      assert.ok(marks.length > 0, `expected the tutorial to carry marked notions: ${file}`);
      for (const mark of marks) {
        assert.ok(glossaryEntryOf({ key: mark.key }) !== null, `unresolved notion mark in ${file}: ${mark.key}`);
      }
    }
  });

  void it("property: one name per concept - unique keys, one spelling of the flagship term (findings #324, #325)", () => {
    const keys = GLOSSARY.map((entry) => entry.key);
    assert.equal(new Set(keys).size, keys.length, "the glossary carries duplicate concepts");
    // The flagship term has one spelling: first-wins, never first-winner.
    assert.ok(keys.includes(asGlossaryKey("first-wins")));
    assert.ok(!keys.includes(asGlossaryKey("first-winner")));
    // The rendering vocabulary is the lens/viewpoint pair: no "look", no "facet" (finding #324).
    for (const forbidden of [asGlossaryKey("look"), asGlossaryKey("facet")]) {
      assert.ok(!keys.includes(forbidden), `the purged name "${forbidden}" is defined as a concept`);
    }
    // Every definition is complete in both tongues - never truncated, no ellipsis.
    for (const entry of GLOSSARY) {
      for (const locale of ["en", "fr"] as const) {
        assert.ok(!entry.definition[locale].includes("…"), `the ${locale} definition of ${entry.key} is truncated`);
        assert.ok(entry.definition[locale].length > 20, `the ${locale} definition of ${entry.key} is empty`);
      }
    }
  });
});
