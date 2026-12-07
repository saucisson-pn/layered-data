import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkStructure } from "./structure-check.ts";

// Anchor tests of the structure checker: each rejection path must
// produce a failure, and a clean tree must produce none.

const BASE_ROOTS = ["src", "server", "harnesses", "docs"];
const CLEAN_TREE = ["src/App.tsx", "src/main.tsx", "src/models/health.ts", "server/main.ts", "docs/plan.md"];

void describe("structure checker", () => {
  void it("accepts a clean tree", () => {
    assert.deepEqual(checkStructure({ trackedFiles: CLEAN_TREE, allowedRoots: BASE_ROOTS }), []);
  });

  void it("rejects an unknown top-level entry", () => {
    const failures = checkStructure({ trackedFiles: [...CLEAN_TREE, "stray/file.ts"], allowedRoots: BASE_ROOTS });
    assert.deepEqual(failures, ["unknown top-level entry: stray"]);
  });

  void it("rejects a jsx file anywhere", () => {
    const failures = checkStructure({ trackedFiles: [...CLEAN_TREE, "src/Widget.jsx"], allowedRoots: BASE_ROOTS });
    assert.ok(failures.some((failure) => failure === "jsx file not allowed: src/Widget.jsx"));
  });

  void it("rejects tsx outside the UI layer", () => {
    const failures = checkStructure({ trackedFiles: [...CLEAN_TREE, "server/Widget.tsx", "src/models/View.tsx"], allowedRoots: BASE_ROOTS });
    assert.ok(failures.includes("tsx outside the UI layer: server/Widget.tsx"));
    assert.ok(failures.includes("tsx outside the UI layer: src/models/View.tsx"));
  });
});
