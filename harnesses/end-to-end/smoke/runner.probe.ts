import { expect, test } from "@playwright/test";

// The N2 execution proof of the admitted runner: this probe uses no
// browser fixture, so the run exercises the pinned @playwright/test
// binary end to end without launching a browser.
test("the pinned runner executes a probe", () => {
  expect(2 * 21).toBe(42);
});
