import { asLayerName, type LayerName } from "../../src/domain/identifiers.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LayerReference } from "../../src/domain/addresses.ts";
import type { RawTree, RawValue } from "../../src/domain/addresses.ts";
import { buildWorkshopInventory } from "../../src/models/workshopInventory.ts";
import type { WorkshopInventory } from "../../src/models/workshopInventory.ts";
import {
  GRAPH_PAD,
  PILL_HEIGHT,
  ROUTE_CORNER_RADIUS,
  layoutRefinementGraph,
  pillWidth,
  routeViolationsOf,
  roundedPathOf,
} from "../../src/models/graphLayout.ts";
import type { GraphPill } from "../../src/models/graphLayout.ts";

// Anchor tests of the refinement graph layout (item 38, original
// #202, #214, #360): the levels wrap to fit the width, the crossing
// descent measurably minimizes the count, every edge is routed
// through the empty channels - no sampled route point ever enters a
// foreign pill - and the engine is deterministic.

/** Builds one tree the compiler's own way. */
function tree(entries: Record<string, RawValue>): RawTree {
  return entries;
}

/** The chain fixture: three generations, one node each. */
function chainInventory(): WorkshopInventory {
  return buildWorkshopInventory({
    trees: {
      [asLayerName("base")]: tree({}),
      [asLayerName("middle")]: tree({ refines: [new LayerReference({ layer: asLayerName("base") })] }),
      [asLayerName("top")]: tree({ refines: [new LayerReference({ layer: asLayerName("middle") })] }),
    },
  });
}

/** The crossing fixture: the sorted order crosses, the barycenter sweep untangles it (#214). */
function crossingInventory(): WorkshopInventory {
  return buildWorkshopInventory({
    trees: {
      [asLayerName("a")]: tree({}),
      [asLayerName("b")]: tree({}),
      [asLayerName("c")]: tree({ refines: [new LayerReference({ layer: asLayerName("b") })] }),
      [asLayerName("d")]: tree({ refines: [new LayerReference({ layer: asLayerName("a") })] }),
    },
  });
}

/** A wide fixture: six long-named layers of one generation, to pin the wrap. */
function wideInventory(): WorkshopInventory {
  const trees: Record<LayerName, RawTree> = {};
  for (let index = 0; index < 6; index += 1) {
    trees[asLayerName("very-long-formalism-name-" + String(index))] = tree({});
  }
  return buildWorkshopInventory({ trees });
}

void describe("the refinement graph layout (item 38)", () => {
  void it("wraps a level wider than the budget onto several rows, and the graph never exceeds the width (#202)", () => {
    const inventory = wideInventory();
    const geometry = layoutRefinementGraph({ inventory, width: 420 });
    assert.ok(geometry.pills.length === 6);
    const rows = new Set(geometry.pills.map((pill) => pill.row));
    assert.ok(rows.size > 1, `expected the level to wrap, got ${rows.size} row(s)`);
    for (const pill of geometry.pills) {
      assert.ok(pill.x + pill.width <= geometry.width + 1, `pill ${pill.name} exceeds the width budget`);
    }
    assert.ok(geometry.width <= 420);
  });

  void it("routes every edge of the chain with endpoints exactly on the borders", () => {
    const geometry = layoutRefinementGraph({ inventory: chainInventory(), width: 900 });
    assert.equal(geometry.routes.length, 2);
    for (const route of geometry.routes) {
      const source = geometry.pills.find((pill) => pill.name === route.from);
      const target = geometry.pills.find((pill) => pill.name === route.to);
      assert.ok(source !== undefined && target !== undefined);
      const first = route.points[0];
      const last = route.points[route.points.length - 1];
      assert.ok(first !== undefined && last !== undefined);
      assert.ok(source.row > target.row, "the chain fixture only walks upward (a refiner points at its parent)");
      // An upward route leaves the source's top edge and enters the target's bottom edge.
      assert.equal(first.y, source.y);
      assert.equal(first.x, source.x + source.width / 2);
      assert.equal(last.y, target.y + target.height);
      assert.equal(last.x, target.x + target.width / 2);
    }
  });

  void it("never routes a point through a foreign pill - the channel-routing property (#360)", () => {
    for (const [name, inventory] of [
      ["chain", chainInventory()],
      ["crossing", crossingInventory()],
      ["wide", wideInventory()],
      ["narrow-chain", chainInventory()],
    ] as const) {
      const geometry = layoutRefinementGraph({ inventory, width: name === "narrow-chain" ? 260 : 900 });
      const violations = routeViolationsOf({ geometry });
      assert.deepEqual(violations, [], `expected no pill traversal on the ${name} fixture`);
    }
  });

  void it("minimizes the measured crossings: the untangled fixture answers zero (#214)", () => {
    const geometry = layoutRefinementGraph({ inventory: crossingInventory(), width: 900 });
    assert.equal(geometry.crossings, 0);
    // Both edges exist and every node is placed.
    assert.equal(geometry.routes.length, 2);
    assert.equal(geometry.pills.length, 4);
  });

  void it("is deterministic: the same inventory and width answer the same geometry", () => {
    const first = layoutRefinementGraph({ inventory: crossingInventory(), width: 700 });
    const second = layoutRefinementGraph({ inventory: crossingInventory(), width: 700 });
    assert.deepEqual(first, second);
  });

  void it("measures the pill width off the label and keeps the outer padding", () => {
    const width = pillWidth({ label: "petrinet-scheme" });
    assert.ok(width > 2 * 12);
    const geometry = layoutRefinementGraph({ inventory: chainInventory(), width: 900 });
    for (const pill of geometry.pills) {
      assert.ok(pill.x >= GRAPH_PAD);
      assert.equal(pill.height, PILL_HEIGHT);
      assert.ok(pill.width >= width - pillWidth({ label: "petrinet-scheme" }) + pillWidth({ label: pill.name }) - 1);
    }
  });

  void it("serializes a rounded route with quadratic corners, clamped on short segments", () => {
    const path = roundedPathOf({
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 10 },
        { x: 20, y: 10 },
      ],
      radius: ROUTE_CORNER_RADIUS,
    });
    assert.match(path, /^M 0 0/);
    assert.ok(path.includes("Q"), `expected a rounded corner, got: ${path}`);
    // A corner tighter than the radius clamps instead of overshooting.
    const clamped = roundedPathOf({
      points: [
        { x: 0, y: 0 },
        { x: 0, y: 4 },
        { x: 8, y: 4 },
      ],
      radius: ROUTE_CORNER_RADIUS,
    });
    assert.ok(clamped.includes("Q 0 4"), `expected the clamped corner at the segment midpoint, got: ${clamped}`);
  });

  void it("reports an unrouted edge as a violation, never silently", () => {
    const geometry = layoutRefinementGraph({ inventory: chainInventory(), width: 900 });
    const broken = { ...geometry, routes: [{ kind: "refines" as const, from: "base", to: "middle", points: [] }] };
    assert.ok(routeViolationsOf({ geometry: broken }).length > 0);
  });

  void it("places every pill of one row on the same line, rows sorted by generation", () => {
    const geometry = layoutRefinementGraph({ inventory: chainInventory(), width: 900 });
    const byRow = new Map<number, GraphPill[]>();
    for (const pill of geometry.pills) {
      const bucket = byRow.get(pill.row) ?? [];
      bucket.push(pill);
      byRow.set(pill.row, bucket);
    }
    for (const bucket of byRow.values()) {
      for (const pill of bucket) {
        assert.equal(pill.y, bucket[0]?.y);
      }
    }
    const base = geometry.pills.find((pill) => pill.name === "base");
    const middle = geometry.pills.find((pill) => pill.name === "middle");
    const top = geometry.pills.find((pill) => pill.name === "top");
    assert.ok(base !== undefined && middle !== undefined && top !== undefined);
    assert.ok(base.row < middle.row && middle.row < top.row);
  });
});
