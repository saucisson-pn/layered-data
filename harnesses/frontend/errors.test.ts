import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  APP_ERROR_CODES,
  RELOAD_ACTION_CODE,
  RENDER_ERROR_CODE,
  boundaryStateFromError,
  initialBoundaryState,
} from "../../src/models/errors.ts";

// Anchor tests of the error-boundary domain model (issue 09): each
// assertion fails if the guarded behavior regresses.

void describe("error boundary domain model", () => {
  void it("exposes exactly the closed set of app error codes", () => {
    assert.deepEqual(APP_ERROR_CODES, ["render-error"]);
    assert.equal(RENDER_ERROR_CODE, "render-error");
    assert.equal(typeof RELOAD_ACTION_CODE, "string");
  });

  void it("starts clean and fails with the stable render-error code", () => {
    assert.deepEqual(initialBoundaryState(), { failed: false });
    assert.deepEqual(boundaryStateFromError(new Error("boom")), { failed: true, code: "render-error" });
    assert.deepEqual(boundaryStateFromError("string failure"), { failed: true, code: "render-error" });
  });
});
