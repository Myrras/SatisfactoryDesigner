/** Where things are: waypoints and moving machines. Pure, like `operations`. */

import type { Grid } from "../ipc/types";
import { canvasOf } from "./operations";
import type { Plan, PlanConnection, Point } from "./types";

/** How far a new waypoint lands from the one it was added to. */
const NEXT = 40;

const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

/** The nearest crossing of the grid; `+ 0` turns `-0` into `0`. */
export const onGrid = (p: Point, { x, y }: Grid): Point => ({
  x: Math.round(p.x / x) * x + 0,
  y: Math.round(p.y / y) * y + 0,
});

export const snapped = (p: Point, grid: Grid) =>
  grid.on ? onGrid(p, grid) : p;

/**
 * A step with the arrow keys goes to a line further on: rounding alone would
 * put a short step right back.
 */
function ahead(from: number, to: number, near: number, step: number): number {
  if (to > from) return Math.max(near, (Math.floor(from / step) + 1) * step);
  if (to < from) return Math.min(near, (Math.ceil(from / step) - 1) * step);
  return from;
}

/**
 * Move a selection. With the grid on it snaps as a whole, by `lead`, the machine
 * under the mouse; `null` for the arrow keys.
 */
export function dragNodes(
  plan: Plan,
  moves: { id: string; position: Point }[],
  grid: Grid,
  lead: string | null,
): Plan {
  if (!grid.on || !moves.length) return moveNodes(plan, moves);
  const first = moves.find((m) => m.id === lead) ?? moves[0];
  const old = plan.nodes.find((n) => n.id === first.id);
  if (!old) return plan;
  const to = first.position;
  let at = onGrid(to, grid);
  if (lead === null) {
    at = {
      x: ahead(old.x, to.x, at.x, grid.x),
      y: ahead(old.y, to.y, at.y, grid.y),
    };
  }
  const x = at.x - to.x;
  const y = at.y - to.y;
  return moveNodes(
    plan,
    moves.map(({ id, position }) => ({
      id,
      position: { x: position.x + x, y: position.y + y },
    })),
  );
}

/** Snap machines that were just put down, together, by the first of `ids`. */
export function settle(plan: Plan, ids: string[], grid: Grid): Plan {
  const moves = plan.nodes
    .filter((n) => ids.includes(n.id))
    .map(({ id, x, y }) => ({ id, position: { x, y } }));
  return dragNodes(plan, moves, grid, ids[0] ?? null);
}

export type SnapScope = "everything" | "outpost" | "selected";

/** What the user is looking at, for a scope. */
export interface View {
  level: string | null;
  selected: ReadonlySet<string>;
}

/** Put existing machines on the grid, each on its own. */
export function snapMachines(
  plan: Plan,
  grid: Grid,
  scope: SnapScope,
  { level, selected }: View,
): Plan {
  let changed = false;
  const nodes = plan.nodes.map((n) => {
    if (scope === "outpost" && n.parent !== level) return n;
    if (scope === "selected" && !selected.has(n.id)) return n;
    const at = onGrid(n, grid);
    if (same(at, n)) return n;
    changed = true;
    return { ...n, ...at };
  });
  return changed ? { ...plan, nodes } : plan;
}

/** `selected`: the waypoints of connections of the selected machines. */
export function snapWaypoints(
  plan: Plan,
  grid: Grid,
  scope: SnapScope,
  { level, selected }: View,
): Plan {
  let changed = false;
  const connections = plan.connections.map((c) => {
    if (!c.waypoints) return c;
    if (scope === "outpost" && canvasOf(plan.nodes, c.from) !== level) return c;
    const touches = [c.from, c.to].some(
      (end) => !end.inside && selected.has(end.node),
    );
    if (scope === "selected" && !touches) return c;
    const waypoints = c.waypoints.map((p) => onGrid(p, grid));
    if (waypoints.every((p, i) => same(p, c.waypoints![i]))) return c;
    changed = true;
    return { ...c, waypoints };
  });
  return changed ? { ...plan, connections } : plan;
}

/**
 * How far the waypoints on a canvas reach to the left and the right; infinite
 * the other way around without any.
 */
export function waypointReach(plan: Plan, level: string | null) {
  const xs = plan.connections.flatMap((c) =>
    canvasOf(plan.nodes, c.from) === level
      ? (c.waypoints ?? []).map((p) => p.x)
      : [],
  );
  return { left: Math.min(...xs), right: Math.max(...xs) };
}

/**
 * Move machines of one canvas. A connection keeps its waypoints where they are,
 * unless the machines at both its ends moved: then they go along.
 */
export function moveNodes(
  plan: Plan,
  moves: { id: string; position: Point }[],
): Plan {
  const to = new Map(moves.map((m) => [m.id, m.position]));
  const by = new Map<string, Point>();
  const nodes = plan.nodes.map((n) => {
    const at = to.get(n.id);
    if (!at || same(at, n)) return n;
    by.set(n.id, { x: at.x - n.x, y: at.y - n.y });
    return { ...n, x: at.x, y: at.y };
  });
  // The same plan when nothing moved, so that it makes no undo step.
  if (!by.size) return plan;

  const connections = plan.connections.map((c) => {
    const delta = by.get(c.from.node);
    // An inner face is on the canvas inside, not where its outpost is.
    const inside = c.from.inside || c.to.inside;
    if (!c.waypoints || inside || !delta || !by.has(c.to.node)) return c;
    const waypoints = c.waypoints.map((p) => ({
      x: p.x + delta.x,
      y: p.y + delta.y,
    }));
    return { ...c, waypoints };
  });
  return { ...plan, nodes, connections };
}

/** Change the waypoints of one connection; returning `old` changes nothing. */
function reroute(
  plan: Plan,
  id: string,
  change: (old: Point[]) => Point[],
): Plan {
  const connection = plan.connections.find((c) => c.id === id);
  if (!connection) return plan;
  const old = connection.waypoints ?? [];
  const waypoints = change(old);
  if (waypoints === old) return plan;
  const next: PlanConnection = { ...connection, waypoints };
  if (!waypoints.length) delete next.waypoints;
  return {
    ...plan,
    connections: plan.connections.map((c) => (c === connection ? next : c)),
  };
}

/** Move a waypoint; on a connection without any, it becomes the first one. */
export const setWaypoint = (
  plan: Plan,
  id: string,
  index: number,
  point: Point,
) =>
  reroute(plan, id, (old) => {
    if (index > old.length || (old[index] && same(old[index], point))) {
      return old;
    }
    const next = [...old];
    next[index] = point;
    return next;
  });

/**
 * Add a waypoint after the one at `index`, a little towards the next; without
 * an index, turn the label at `spot.at` into the first one.
 */
export function addWaypoint(
  plan: Plan,
  id: string,
  index: number | null,
  spot: { at: Point; target: Point },
  snap: (p: Point) => Point = (p) => p,
  step: number = NEXT,
): Plan {
  return reroute(plan, id, (old) => {
    if (index === null) return old.length ? old : [snap(spot.at)];
    const from = old[index];
    if (!from) return old;
    const next = old[index + 1] ?? spot.target;
    const length = Math.hypot(next.x - from.x, next.y - from.y);
    const part = length ? Math.min(NEXT, length / 2) / length : 0;
    let point = snap(
      length
        ? {
            x: from.x + (next.x - from.x) * part,
            y: from.y + (next.y - from.y) * part,
          }
        : { x: from.x + NEXT, y: from.y },
    );
    // The grid can put it back on the one it was added to.
    if (same(point, from)) point = { x: from.x + step, y: from.y };
    return [...old.slice(0, index + 1), point, ...old.slice(index + 1)];
  });
}

export const removeWaypoint = (plan: Plan, id: string, index: number) =>
  reroute(plan, id, (old) =>
    old[index] ? old.filter((_, i) => i !== index) : old,
  );

/**
 * Move a waypoint onto the straight line between its neighbours, sideways or up
 * and down, whichever is nearer. `source` and `target` are the ports.
 */
export const alignWaypoint = (
  plan: Plan,
  id: string,
  index: number,
  source: Point,
  target: Point,
) =>
  reroute(plan, id, (old) => {
    const p = old[index];
    if (!p) return old;
    const a = old[index - 1] ?? source;
    const b = old[index + 1] ?? target;
    const ways: Point[] = [];
    if (a.y !== b.y) {
      ways.push({ x: a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y), y: p.y });
    }
    if (a.x !== b.x) {
      ways.push({ x: p.x, y: a.y + ((p.x - a.x) * (b.y - a.y)) / (b.x - a.x) });
    }
    const far = (q: Point) => Math.hypot(q.x - p.x, q.y - p.y);
    const [nearest] = ways.sort((q, r) => far(q) - far(r));
    if (!nearest || same(nearest, p)) return old;
    return old.map((q, i) => (i === index ? nearest : q));
  });
