import { describe, expect, test } from "vitest";

import type { Point } from "../plan/types";
import { curvePath, halfway, LOOP, route2d, routeDirect } from "./route";

const at = (x: number, y: number): Point => ({ x, y });

/** The pieces that have a length, as directions: R, L, D, U. */
function turns(points: Point[]): string {
  let way = "";
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    expect(dx === 0 || dy === 0, `slanted piece in ${way}`).toBe(true);
    if (!dx && !dy) continue;
    const next = dx > 0 ? "R" : dx < 0 ? "L" : dy > 0 ? "D" : "U";
    if (!way.endsWith(next)) way += next;
  }
  return way;
}

const through = (points: Point[], waypoints: Point[]) => {
  let from = 0;
  for (const w of waypoints) {
    from = points.findIndex((p, i) => i >= from && p.x === w.x && p.y === w.y);
    expect(from, `${w.x},${w.y} in order`).toBeGreaterThanOrEqual(0);
  }
};

const source = at(0, 0);

describe("2D route", () => {
  test.each([
    ["right", at(200, 100), "RDR"],
    ["right and above", at(200, -100), "RUR"],
    ["level", at(200, 0), "R"],
    ["left", at(-200, 0), "RDLUR"],
    ["left and far below", at(-200, 300), "RDLDR"],
    ["left and far above", at(-200, -300), "RULUR"],
    ["straight below", at(0, 300), "RDLDR"],
  ])("target %s", (_, target, way) => {
    const points = route2d(source, target, []);
    expect(points[0]).toEqual(source);
    expect(points[points.length - 1]).toEqual(target);
    expect(turns(points)).toBe(way);
  });

  test("a machine to itself loops below its ports", () => {
    const points = route2d(at(96, 0), at(0, 24), [], true);
    expect(turns(points)).toBe("RDLUR");
    expect(Math.max(...points.map((p) => p.y))).toBe(24 + LOOP);
  });

  test.each([
    ["between", [at(100, 50)], at(200, 100)],
    ["left of the source, level", [at(-100, 0)], at(200, 0)],
    ["left of the source, below", [at(-100, 60)], at(200, 100)],
    ["past the target", [at(400, 100)], at(200, 100)],
    ["level with the target, past it", [at(400, 0)], at(200, 0)],
    ["straight below the source", [at(0, 120)], at(200, 0)],
    ["straight above the target", [at(200, -90)], at(200, 0)],
    ["back and forth", [at(300, 0), at(100, 0), at(250, 0)], at(400, 0)],
    ["up and down", [at(100, 80), at(100, -80), at(100, 40)], at(200, 0)],
    ["target left", [at(150, 40), at(-250, 40)], at(-200, 0)],
  ])("with waypoints %s", (_, waypoints, target) => {
    const points = route2d(source, target, waypoints);
    through(points, waypoints);
    const way = turns(points);
    expect(way.startsWith("R"), way).toBe(true);
    expect(way.endsWith("R"), way).toBe(true);
    expect(way).not.toMatch(/RL|LR|UD|DU/);
  });
});

test("draws direct lines, and a machine to itself around it", () => {
  const w = [at(50, 90)];
  expect(routeDirect(source, at(100, 0), w)).toEqual([
    source,
    w[0],
    at(100, 0),
  ]);
  const around = routeDirect(at(96, 0), at(0, 0), [], true);
  expect(around).toEqual(route2d(at(96, 0), at(0, 0), [], true));
  expect(halfway(around)).toEqual(at(48, LOOP));
  expect(routeDirect(at(96, 0), at(0, 0), w, true)).toHaveLength(5);
});

test("curves through every waypoint, level at the ports", () => {
  const path = curvePath(source, at(300, 0), [at(150, 90)]);
  expect(path).toContain("150,90 C");
  // The first handle lies level with the source, the last with the target.
  expect(path).toMatch(/^M 0,0 C [\d.]+,0 /);
  expect(path).toMatch(/,0 300,0$/);
  // As is a level piece between, so that it does not sag.
  const long = curvePath(source, at(900, 0), [at(150, 90), at(750, 90)]);
  expect(long).toContain("150,90 C 350,90 550,90 750,90");
});
