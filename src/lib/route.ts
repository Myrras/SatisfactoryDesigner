/** The geometry of a connection, from the source's right to the target's left. */

import { getBezierPath, Position } from "@xyflow/react";

import type { Settings } from "../ipc/types";
import type { Point } from "../plan/types";
import { SCALE, toPlan, toView } from "./view";

/** How far a line sticks out of a port before it turns. */
const STUB = 20;
/** How far below its ports a line runs around machines. */
export const LOOP = 80;

const shift = (p: Point, x: number, y = 0): Point => ({
  x: p.x + x,
  y: p.y + y,
});

/** Whether a line of horizontal and vertical pieces doubles back on itself. */
function turnsBack(points: Point[]): boolean {
  let x = 0;
  let y = 0;
  for (let i = 1; i < points.length; i++) {
    const dx = Math.sign(points[i].x - points[i - 1].x);
    const dy = Math.sign(points[i].y - points[i - 1].y);
    if (!dx && !dy) continue;
    if (dx === -x && dy === -y) return true;
    x = dx;
    y = dy;
  }
  return false;
}

/**
 * Only horizontal and vertical pieces through the waypoints. Each leg is the
 * first way that does not double back on the line so far.
 */
export function route2d(
  source: Point,
  target: Point,
  waypoints: Point[],
  self = false,
): Point[] {
  const path = [source];
  // Leave to the right before going anywhere else.
  if ((waypoints[0] ?? target).x <= source.x) path.push(shift(source, STUB));

  const extend = (ways: Point[][], after: Point[] = []) => {
    const fits = (way: Point[]) =>
      !turnsBack([shift(source, -1), ...path, ...way, ...after]);
    path.push(...(ways.find(fits) ?? ways[0]));
  };
  const corners = (to: Point) => {
    const at = path[path.length - 1];
    const across = [{ x: to.x, y: at.y }, to];
    const down = [{ x: at.x, y: to.y }, to];
    const flat = path.length < 2 || path[path.length - 2].y === at.y;
    return { at, across, down, flat };
  };

  for (const to of waypoints) {
    const { at, across, down, flat } = corners(to);
    const under = (by: number) => [
      shift(at, 0, by),
      { x: to.x, y: at.y + by },
      to,
    ];
    const beside = (by: number) => [
      shift(at, by),
      { x: at.x + by, y: to.y },
      to,
    ];
    extend([
      ...(flat ? [across, down] : [down, across]),
      under(LOOP),
      under(-LOOP),
      beside(STUB),
      beside(-STUB),
    ]);
  }

  const { at, down } = corners(target);
  const before = target.x - STUB;
  const via = (x: number) => [{ x, y: at.y }, { x, y: target.y }, target];
  const around = (y: number) => [
    { x: at.x, y },
    { x: before, y },
    { x: before, y: target.y },
    target,
  ];
  const apart = !self && Math.abs(at.y - target.y) > LOOP + STUB;
  const ahead = via((at.x + target.x) / 2);
  extend(
    [
      // Without waypoints the middle of the way is where the label looks best.
      ...(target.x > at.x
        ? waypoints.length
          ? [down, ahead]
          : [ahead, down]
        : []),
      via(before),
      around(apart ? (at.y + target.y) / 2 : Math.max(at.y, target.y) + LOOP),
      around(Math.min(at.y, target.y) - LOOP),
    ],
    // It has to arrive going right.
    [shift(target, 1)],
  );
  return path;
}

/** Straight pieces through the waypoints. */
export function routeDirect(
  source: Point,
  target: Point,
  waypoints: Point[],
  self = false,
): Point[] {
  if (!self) return [source, ...waypoints, target];
  // A straight line back to its own machine would hide behind it.
  if (!waypoints.length) return route2d(source, target, [], true);
  return [
    source,
    shift(source, STUB),
    ...waypoints,
    shift(target, -STUB),
    target,
  ];
}

export const linePath = (points: Point[]) =>
  `M ${points.map((p) => `${p.x},${p.y}`).join(" L ")}`;

/** How far aside a curve can go for a turn, with room to spare between columns. */
const ASIDE = 96;

/** A smooth line through the waypoints, level where it meets the ports. */
export function curvePath(
  source: Point,
  target: Point,
  waypoints: Point[],
): string {
  const points = [source, ...waypoints, target];
  /** Which way the line runs at each point. */
  const ways = points.map((_, i) => {
    if (i === 0 || i === points.length - 1) return { x: 1, y: 0 };
    const [before, at, after] = points.slice(i - 1);
    // A level piece stays level, or it would sag into what is beside it.
    const level = (a: Point, b: Point) =>
      Math.abs(b.y - a.y) * 20 <= Math.abs(b.x - a.x)
        ? Math.sign(b.x - a.x)
        : 0;
    const way = level(at, after) || level(before, at);
    if (way) return { x: way, y: 0 };
    const x = after.x - before.x;
    const y = after.y - before.y;
    const length = Math.hypot(x, y) || 1;
    return { x: x / length, y: y / length };
  });
  const pieces = points.slice(1).map((b, i) => {
    const a = points[i];
    const room = Math.max(Math.abs(b.x - a.x), ASIDE);
    /** Long for a smooth turn, but not so that it goes behind what is beside. */
    const reach = ({ x }: Point) =>
      Math.min(
        Math.hypot(b.x - a.x, b.y - a.y) / 3,
        room / Math.max(Math.abs(x), 0.01),
      );
    const [from, to] = [ways[i], ways[i + 1]];
    const out = shift(a, from.x * reach(from), from.y * reach(from));
    const in_ = shift(b, -to.x * reach(to), -to.y * reach(to));
    return `C ${out.x},${out.y} ${in_.x},${in_.y} ${b.x},${b.y}`;
  });
  return `M ${source.x},${source.y} ${pieces.join(" ")}`;
}

/** The point halfway along a line of straight pieces. */
export function halfway(points: Point[]): Point {
  const lengths = points
    .slice(1)
    .map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y));
  let left = lengths.reduce((a, b) => a + b, 0) / 2;
  for (const [i, length] of lengths.entries()) {
    if (length && left <= length) {
      const a = points[i];
      const b = points[i + 1];
      const part = left / length;
      return shift(a, (b.x - a.x) * part, (b.y - a.y) * part);
    }
    left -= length;
  }
  return points[0];
}

/** Which waypoint carries the label. The others are small handles. */
export const labelledOf = (waypoints: Point[]) =>
  Math.floor((waypoints.length - 1) / 2);

/** A line on the canvas, for machines of this size, and where its label goes. */
export function drawLine(
  style: Settings["connectionStyle"],
  size: number,
  source: Point,
  target: Point,
  waypoints: Point[] = [],
  self = false,
): { path: string; middle: Point; label: Point } {
  const line = (path: string, middle: Point) => ({
    path,
    middle,
    label: waypoints[labelledOf(waypoints)] ?? middle,
  });
  if (style !== "curves") {
    const route = style === "2d" ? route2d : routeDirect;
    const points = route(
      toPlan(source, size),
      toPlan(target, size),
      waypoints.map((p) => toPlan(p, size)),
      self,
    ).map((p) => toView(p, size));
    return line(linePath(points), halfway(points));
  }
  const [path, x, y] = getBezierPath({
    sourceX: source.x,
    sourceY: source.y,
    sourcePosition: Position.Right,
    targetX: target.x,
    targetY: target.y,
    targetPosition: Position.Left,
  });
  if (waypoints.length) {
    return line(curvePath(source, target, waypoints), { x, y });
  }
  if (!self) return line(path, { x, y });
  // A machine feeding itself would draw a line straight behind it: loop below.
  const middle = {
    x: (source.x + target.x) / 2,
    y: Math.max(source.y, target.y) + LOOP * SCALE * size,
  };
  return line(
    `M ${source.x},${source.y} ` +
      `C ${source.x + 100},${source.y} ${source.x + 100},${middle.y} ${middle.x},${middle.y} ` +
      `S ${target.x - 100},${target.y} ${target.x},${target.y}`,
    middle,
  );
}
