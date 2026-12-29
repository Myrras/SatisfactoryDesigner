import { expect, test } from "vitest";

import {
  boxOf,
  machineToPlan,
  machineToView,
  spreadOf,
  toPlan,
  toView,
} from "./view";

const box = boxOf("recipe", 1, 1);
const at = (...places: [number, number][]) =>
  places.map(([x, y]) => ({ at: { x, y }, box }));

test("a place on the plan survives the way to the canvas and back", () => {
  const p = { x: -752.5, y: 11 };
  expect(toPlan(toView(p, 1), 1)).toEqual(p);
  for (const [size, spread] of [
    [1, 1],
    [1.2, 1],
    [2.1, 1.37],
  ]) {
    for (const box of [boxOf("recipe", 1, 1), boxOf("storage", 0, 2)]) {
      const there = machineToView(p, box, size, spread);
      const back = machineToPlan(there, box, size, spread);
      expect(back.x).toBeCloseTo(p.x, 9);
      expect(back.y).toBeCloseTo(p.y, 9);
    }
  }
});

test("a machine grows about its middle", () => {
  const small = machineToView({ x: 0, y: 0 }, box, 1, 1);
  const large = machineToView({ x: 0, y: 0 }, box, 1.5, 1);
  expect([small.x - large.x, small.y - large.y]).toEqual([48, 27]);
});

test("a canvas spreads no further than its closest machines need", () => {
  // Room enough, or nothing to keep apart.
  expect(spreadOf(at([0, 0], [300, 0], [0, 200]), 1.2)).toBe(1);
  expect(spreadOf(at([0, 0]), 1.2)).toBe(1);
  expect(spreadOf(at([0, 0], [96, 0]), 0.9)).toBe(1);
  // Side by side, above each other, and already over each other.
  expect(spreadOf(at([0, 0], [96, 0]), 1.2)).toBeCloseTo(1.2);
  expect(spreadOf(at([0, 0], [0, 54]), 1.2)).toBeCloseTo(1.2);
  expect(spreadOf(at([0, 0], [20, 10]), 1.2)).toBe(1.2);
  // In between they keep the gap that they had.
  const spread = spreadOf(at([0, 0], [120, 0]), 1.5);
  expect(spread).toBeGreaterThan(1);
  expect(spread).toBeLessThan(1.5);
  expect(240 * spread - 192 * 1.5).toBeCloseTo(48);
});
