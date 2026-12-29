/**
 * The canvas draws a plan larger than its numbers say, so that machines have
 * room for their names and big ports. Every place on it grows as much, which
 * keeps straight lines straight and what fits beside each other apart.
 */

import type { NodeKind, Point } from "../plan/types";

export const SCALE = 2;

/**
 * How much further up a machine starts than its place says. All reach a little
 * past it on both sides; a storage has its ports lower than the others.
 */
const lift = (type?: NodeKind["type"]) => (type === "storage" ? -24 : 8);

export const toView = ({ x, y }: Point): Point => ({
  x: x * SCALE,
  y: y * SCALE,
});
export const toPlan = ({ x, y }: Point): Point => ({
  x: x / SCALE,
  y: y / SCALE,
});

/** The top left corner of a machine; the panels of an outpost have no type. */
export const machineToView = (
  { x, y }: Point,
  type?: NodeKind["type"],
): Point => ({ x: x * SCALE, y: y * SCALE - lift(type) });
export const machineToPlan = (
  { x, y }: Point,
  type?: NodeKind["type"],
): Point => ({ x: x / SCALE, y: (y + lift(type)) / SCALE });
