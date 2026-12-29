import { expect, test } from "vitest";

import {
  boxOf,
  extentOf,
  machineToPlan,
  machineToView,
  MAP,
  REALISTIC_MAP,
  SCALE,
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

test("a machine stays on its place on the map, whatever its size", () => {
  const spot = (size: number, spread: number) => {
    const corner = machineToView({ x: 420, y: -910 }, box, size, spread);
    const map = toView(MAP, spread);
    const side = MAP.side * SCALE * spread;
    return [
      (corner.x + (box.width / 2) * size - map.x) / side,
      (corner.y + (box.height / 2) * size - map.y) / side,
    ];
  };
  const [x, y] = spot(1, 1);
  for (const [size, spread] of [
    [0.9, 1],
    [1.2, 1.1],
    [2.1, 2.1],
  ]) {
    const now = spot(size, spread);
    expect(now[0]).toBeCloseTo(x, 9);
    expect(now[1]).toBeCloseTo(y, 9);
  }
});

test("both maps have the same things in the same places", () => {
  // Two holes and a lake: how far to the right and down in each picture.
  for (const [plain, realistic] of [
    [
      [0.4106, 0.6742],
      [0.406, 0.6726],
    ],
    [
      [0.4646, 0.714],
      [0.458, 0.7104],
    ],
    [
      [0.641, 0.784],
      [0.6286, 0.778],
    ],
  ]) {
    const on = (map: typeof MAP, [right, down]: number[]) => [
      map.x + right * map.side,
      map.y + down * map.side,
    ];
    const [x, y] = on(MAP, plain);
    const [x2, y2] = on(REALISTIC_MAP, realistic);
    expect(Math.hypot(x2 - x, y2 - y)).toBeLessThan(10);
  }
});

test("a canvas spreads no further than its closest machines need", () => {
  // Room enough, or nothing to keep apart.
  expect(spreadOf(at([0, 0], [300, 0], [0, 200]), [], 1.2)).toBe(1);
  expect(spreadOf(at([0, 0]), [], 1.2)).toBe(1);
  expect(spreadOf(at([0, 0], [96, 0]), [], 0.9)).toBe(1);
  // Side by side, above each other, and already over each other.
  expect(spreadOf(at([0, 0], [96, 0]), [], 1.2)).toBeCloseTo(1.2);
  expect(spreadOf(at([0, 0], [0, 54]), [], 1.2)).toBeCloseTo(1.2);
  expect(spreadOf(at([0, 0], [20, 10]), [], 1.2)).toBe(1.2);
  // In between they keep the gap that they had.
  const spread = spreadOf(at([0, 0], [120, 0]), [], 1.5);
  expect(spread).toBeGreaterThan(1);
  expect(spread).toBeLessThan(1.5);
  expect(240 * spread - 192 * 1.5).toBeCloseTo(48);
});

test("a canvas spreads for the points of lines beside a machine too", () => {
  // The machine is 96 wide and 54 high on the plan, and starts 4 above its place.
  const spread = (x: number, y: number, size: number) =>
    spreadOf(at([0, 0]), [{ x, y }], size);
  // Far enough, or under the machine already.
  expect(spread(120, 20, 1.2)).toBe(1);
  expect(spread(48, 80, 1.2)).toBe(1);
  expect(spread(90, 20, 2.1)).toBe(1);
  // Against it, on each side.
  for (const [x, y] of [
    [97, 20],
    [-1, 20],
    [48, 51],
    [48, -5],
  ]) {
    const by = spread(x, y, 1.5);
    expect(by).toBeGreaterThan(1.4);
    const { x: left, y: top } = machineToView({ x: 0, y: 0 }, box, 1.5, by);
    const p = toView({ x, y }, by);
    const inside =
      p.x > left && p.x < left + 288 && p.y > top && p.y < top + 162;
    expect(inside).toBe(false);
  }
});

test("ports are spread over the height of a machine, as they are drawn", () => {
  const ports = (inputs: number, outputs: number, size: number) =>
    extentOf(
      boxOf("recipe", inputs, outputs),
      { in: inputs, out: outputs },
      size,
    ).ports;
  // As measured in Chrome, in pixels on the canvas at size 1.
  expect(ports(3, 2, 2)).toEqual({ in: [36, 84, 132], out: [48, 120] });
  expect(ports(4, 2, 2)).toEqual({ in: [36, 84, 132, 180], out: [60, 156] });
  expect(ports(1, 1, 1)).toEqual({ in: [27], out: [27] });
});
