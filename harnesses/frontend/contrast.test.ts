import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  CONTRAST_PAIRS,
  THEME_BLOCK_PATTERN,
  contrastRatio,
  measureTheme,
  parseHexColor,
  themeVariablesOf,
} from "../../src/models/contrast.ts";

/** Measures one raw pair of hex strings through the branded boundary. */
function ratioOf(foreground: string, background: string): number {
  return contrastRatio({ foreground: parseHexColor(foreground), background: parseHexColor(background) });
}

// Anchor tests of the WCAG contrast harness (item 42): the math is
// the WCAG's own formula (pinned against its published boundary
// values), and the CONTRACT is measured off the real shipped
// stylesheet - every declared pair of BOTH themes clears its AA
// threshold or the harness fails. The dark theme's error red is the
// regression the harness exists to catch: the light red is 3.7:1 on
// the dark page, and inheriting it silently was the bug.

/** The shipped stylesheet, read as it ships. */
const CSS = readFileSync("src/index.css", "utf8");

void describe("the WCAG contrast math (item 42)", () => {
  void it("matches the WCAG's own published boundary values", () => {
    // Black on white is the maximum, 21:1.
    assert.ok(Math.abs(ratioOf("#000000", "#ffffff") - 21) < 1e-9);
    // White on #767676 is the AA boundary for body text: 4.54:1 (the
    // WCAG's own worked example) - assert it clears 4.5 and stays under 4.6.
    const boundary = ratioOf("#767676", "#ffffff");
    assert.ok(boundary >= 4.5, `expected the AA boundary, got ${boundary}`);
    assert.ok(boundary < 4.6, `expected the AA boundary, got ${boundary}`);
    // The ratio is symmetric and never below 1.
    assert.ok(Math.abs(ratioOf("#ffffff", "#767676") - boundary) < 1e-9);
    assert.ok(ratioOf("#0f172a", "#0f172a") === 1);
    // A malformed color is a loud failure at the parse boundary, never a guess.
    assert.throws(() => parseHexColor("white"));
    assert.throws(() => parseHexColor("#dc262"));
  });
});

void describe("the shipped contrast contract (item 42)", () => {
  void it("measures every declared pair of both themes at AA or better", () => {
    const themes = themeVariablesOf({ css: CSS });
    assert.deepEqual(Object.keys(themes).sort(), ["dark", "light"], "expected exactly the two shipped themes");
    for (const [theme, variables] of Object.entries(themes)) {
      const measured = measureTheme({ variables });
      assert.equal(measured.length, CONTRAST_PAIRS.length);
      for (const result of measured) {
        assert.ok(
          result.passes,
          `${theme}: ${result.pair.what} is ${result.ratio.toFixed(2)}:1, below the ${result.pair.minimumRatio}:1 threshold (${result.foreground} on ${result.background})`,
        );
      }
    }
  });

  void it("redecalres the error red in the dark block - the inherited light red fails on the dark page", () => {
    // The regression guard: the dark block must declare its own
    // --error. Before item 42 the dark theme inherited #dc2626,
    // which measures 3.7:1 on the dark page and 3.03:1 on the dark
    // surfaces - below the 4.5:1 the contract requires.
    const darkBlock = [...CSS.matchAll(THEME_BLOCK_PATTERN)].find((match) => match[1] === "dark")?.[2] ?? "";
    assert.match(darkBlock, /--error\s*:\s*#[0-9a-f]{6}\s*;/, "the dark theme must declare its own error red");
    const themes = themeVariablesOf({ css: CSS });
    assert.notEqual(themes.dark?.["--error"], themes.light?.["--error"]);
    // The inherited light red would fail: pin the measurement that
    // motivated the fix, so nobody "simplifies" the redeclaration away.
    assert.ok(ratioOf("#dc2626", themes.dark?.["--page-background"] ?? "") < 4.5);
  });
});
