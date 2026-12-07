import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_VISIBLE_TOASTS,
  TOAST_VARIANTS,
  isToastVariant,
  toastCode,
  toastReducer,
} from "../../src/models/toast.ts";
import { createToastService } from "../../src/services/toast.ts";

// Anchor tests of the toast domain and application layers (issue 09):
// each assertion fails if the guarded behavior regresses.

void describe("toast domain model", () => {
  void it("rejects unknown or empty toast codes at the boundary", () => {
    assert.equal(toastCode("probe-failed"), "probe-failed");
    assert.throws(() => toastCode(""), /unknown toast code/);
    assert.throws(() => toastCode("saved"), /unknown toast code/);
  });

  void it("accepts exactly the closed set of variants", () => {
    for (const variant of TOAST_VARIANTS) assert.equal(isToastVariant(variant), true);
    assert.equal(isToastVariant("critical"), false);
    assert.equal(isToastVariant(undefined), false);
  });

  void it("add appends, dismiss removes exactly one, clear empties", () => {
    let state = toastReducer([], { type: "add", id: 1, variant: "info", code: toastCode("probe-failed") });
    state = toastReducer(state, { type: "add", id: 2, variant: "error", code: toastCode("probe-failed") });
    assert.deepEqual(
      state.map((toast) => toast.id),
      [1, 2],
    );
    state = toastReducer(state, { type: "dismiss", id: 1 });
    assert.deepEqual(
      state.map((toast) => toast.id),
      [2],
    );
    state = toastReducer(state, { type: "clear" });
    assert.deepEqual(state, []);
  });

  void it("property: the stack never exceeds the visible cap and keeps order", () => {
    let state = toastReducer([], { type: "clear" });
    for (let index = 0; index < MAX_VISIBLE_TOASTS + 7; index += 1) {
      state = toastReducer(state, { type: "add", id: index, variant: "success", code: toastCode("probe-failed") });
      assert.ok(state.length <= MAX_VISIBLE_TOASTS);
      const ids = state.map((toast) => toast.id);
      assert.deepEqual([...ids].sort((left, right) => left - right), ids);
    }
    assert.equal(state[0]?.id, 7);
  });
});

void describe("createToastService", () => {
  void it("assigns increasing ids and notifies subscribers on every change", () => {
    const service = createToastService();
    let notifications = 0;
    const unsubscribe = service.subscribe(() => {
      notifications += 1;
    });
    const first = service.push({ variant: "success", code: toastCode("probe-failed") });
    const second = service.push({ variant: "error", code: toastCode("probe-failed") });
    assert.equal(first, 0);
    assert.equal(second, 1);
    assert.deepEqual(
      service.list().map((toast) => toast.code),
      ["probe-failed", "probe-failed"],
    );
    service.dismiss(first);
    assert.deepEqual(
      service.list().map((toast) => toast.id),
      [second],
    );
    assert.equal(notifications, 3);
    unsubscribe();
    service.clear();
    assert.equal(notifications, 3);
    assert.deepEqual(service.list(), []);
  });
});
