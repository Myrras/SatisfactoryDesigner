/** Finds a place on the canvas for a label that belongs to no single line. */

import type { Point } from "../plan/types";

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const around = (
  { x, y }: Point,
  width: number,
  height: number,
): Rect => ({
  left: x - width / 2,
  top: y - height / 2,
  right: x + width / 2,
  bottom: y + height / 2,
});

const cover = (a: Rect, b: Rect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** How many steps to look to each side. */
const REACH = 40;
/** From the closest one. */
const STEPS = Array.from({ length: (2 * REACH + 1) ** 2 }, (_, i) => ({
  x: (i % (2 * REACH + 1)) - REACH,
  y: Math.floor(i / (2 * REACH + 1)) - REACH,
})).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));

/** The middle of the free place closest to `at`; above all of it if far away. */
export function roomFor(
  at: Point,
  width: number,
  height: number,
  taken: Rect[],
  step: number,
): Point {
  const reach = around(at, width + 2 * REACH * step, height + 2 * REACH * step);
  const near = taken.filter((r) => cover(r, reach));
  const free = STEPS.find(({ x, y }) => {
    const spot = { x: at.x + x * step, y: at.y + y * step };
    const own = around(spot, width, height);
    return !near.some((r) => cover(r, own));
  });
  return free
    ? { x: at.x + free.x * step, y: at.y + free.y * step }
    : { x: at.x, y: Math.min(...taken.map((r) => r.top)) - height / 2 };
}
