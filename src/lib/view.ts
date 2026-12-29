/**
 * The canvas draws a plan larger than its numbers say, so that machines have
 * room for their names and big ports.
 *
 * Machines grow with the size in the settings, about their middle. Places only
 * move apart, by the `spread` of a canvas, as far as its closest machines need.
 * A port that is alone on its side is at that middle, so that a straight line to
 * it stays straight. Ports above each other move apart with the machine: where
 * it grows more than the places, a level line to one gets a small slope or step.
 */

import type { NodeKind, Point } from "../plan/types";

export const SCALE = 2;

/**
 * The maps of the game on the plan: a unit is a meter, and places are the
 * coordinates of the game. Never change it, or plans lose their place on it.
 */
export const MAP = { x: -3246, y: -3750, side: 7500 };
/** This one shows a bit more; measured by laying it over the other. */
export const REALISTIC_MAP = { x: -3306, y: -3897, side: 7737 };

/** What 100% in the settings stands for. */
export const FACTORY_SIZE = 1.2;
export const WAYPOINT_SIZE = 1.2;

/** How much room machines beside or below each other keep, if they had it. */
const GAP = { x: 96, y: 24 };

/** From one port to the next below it, at size 1. */
const ROW = 48;

/** What a machine takes on the canvas, at size 1. */
export interface Box {
  /**
   * How much further up it starts than its place says. All reach a little past
   * it on both sides; a storage has its ports lower than the others.
   */
  lift: number;
  width: number;
  height: number;
}

/** As the styles of `MachineNode` make it. */
export const boxOf = (
  type: NodeKind["type"],
  inputs: number,
  outputs: number,
): Box => ({
  lift: type === "storage" ? -24 : 8,
  width: inputs && outputs ? 192 : 144,
  height: Math.max(108, 24 + ROW * Math.max(inputs, outputs)),
});

/** The panels of an outpost: these grow from their corner. */
export const PANEL_BOX: Box = { lift: 8, width: 0, height: 0 };

export const toView = ({ x, y }: Point, spread: number): Point => ({
  x: x * SCALE * spread,
  y: y * SCALE * spread,
});
export const toPlan = ({ x, y }: Point, spread: number): Point => ({
  x: x / (SCALE * spread),
  y: y / (SCALE * spread),
});

/** From where a machine starts to its middle, on the plan and on the canvas. */
const middle = ({ lift, width, height }: Box, size: number) => ({
  plan: { x: width / 2 / SCALE, y: (height / 2 - lift) / SCALE },
  view: { x: (width / 2) * size, y: (height / 2) * size },
});

/** The top left corner of a machine. */
export function machineToView(
  p: Point,
  box: Box,
  size: number,
  spread: number,
): Point {
  const { plan, view } = middle(box, size);
  const { x, y } = toView({ x: p.x + plan.x, y: p.y + plan.y }, spread);
  return { x: x - view.x, y: y - view.y };
}
export function machineToPlan(
  p: Point,
  box: Box,
  size: number,
  spread: number,
): Point {
  const { plan, view } = middle(box, size);
  const { x, y } = toPlan({ x: p.x + view.x, y: p.y + view.y }, spread);
  return { x: x - plan.x, y: y - plan.y };
}

/**
 * What a machine or panel with so many ports takes up around its place, on the
 * plan of a canvas that is not spread, and how far below its top they are.
 */
export function extentOf(
  box: Box,
  counts: { in: number; out: number },
  size: number,
) {
  const rows = Math.max(counts.in, counts.out);
  const panel = box === PANEL_BOX;
  // As the styles of `PortPanel` make it, with a button above the ports.
  const height = panel ? 76 + ROW * rows : box.height;
  const { x: left, y: top } = toPlan(
    machineToView({ x: 0, y: 0 }, box, size, 1),
    1,
  );
  const drawn = (length: number) => (length * size) / SCALE;
  // On a machine, a side with fewer ports than the other has them further apart.
  const row = (count: number) => (panel ? ROW : (height - 24) / count);
  const ports = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      drawn((panel ? 64 : 12) + row(count) * (i + 0.5)),
    );
  return {
    left,
    top,
    width: drawn(panel ? 56 : box.width),
    height: drawn(height),
    ports: { in: ports(counts.in), out: ports(counts.out) },
  };
}

/**
 * How far to move the places on a canvas apart, so that machines of this size
 * cover each other, and the points of lines beside them, no more than at size 1.
 * As much as they grow is always enough, and less if they have room around them.
 */
export function spreadOf(
  machines: { at: Point; box: Box }[],
  waypoints: Point[],
  size: number,
): number {
  if (size <= 1) return 1;
  const all = machines.map(({ at, box }) => {
    const { x, y } = machineToView(at, box, 1, 1);
    const { width, height } = box;
    return { x: x + width / 2, y: y + height / 2, width, height };
  });
  /** For two that are `apart` and need `length` between their middles. */
  const need = (apart: number, length: number, gap: number) =>
    apart < length
      ? size
      : (length * size + Math.min(gap, apart - length)) / apart;
  let spread = 1;
  for (const [i, a] of all.entries()) {
    for (const b of all.slice(i + 1)) {
      const x = need(Math.abs(a.x - b.x), (a.width + b.width) / 2, GAP.x);
      const y = need(Math.abs(a.y - b.y), (a.height + b.height) / 2, GAP.y);
      spread = Math.max(spread, Math.min(x, y));
    }
  }
  const points = waypoints.map((p) => toView(p, 1));
  for (const { x, y, width, height } of all) {
    for (const p of points) {
      const [across, down] = [Math.abs(p.x - x), Math.abs(p.y - y)];
      // Under the machine at size 1 already.
      if (across < width / 2 && down < height / 2) continue;
      const beside = need(across, width / 2, GAP.y);
      const below = need(down, height / 2, GAP.y);
      spread = Math.max(spread, Math.min(beside, below));
    }
  }
  return Math.min(spread, size);
}

/**
 * Below this zoom most text on machines is too small to read, and they show
 * large icons, their name and their number instead. For machines of size 1.
 */
const FAR = 0.7;
/** And below this one their names, in one or two lines, too. */
const NAMELESS = 0.47;

/** Give the canvas the view for machines that show this large. */
export function showFar(canvas: Element, shown: number) {
  canvas.toggleAttribute("data-far", shown < FAR);
  canvas.toggleAttribute("data-named", shown < FAR && shown >= NAMELESS);
}
