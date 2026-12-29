import { expect, test } from "vitest";

import { copyText, pasteText } from "./clipboard";
import {
  addNode,
  addPort,
  emptyPlan,
  groupNodes,
  movePort,
  portOrder,
  removePort,
  specialKind,
} from "./operations";
import {
  addWaypoint,
  alignWaypoint,
  dragNodes,
  moveNodes,
  onGrid,
  removeWaypoint,
  settle,
  setWaypoint,
  snapMachines,
  snapWaypoints,
  waypointReach,
} from "./layout";
import type { Plan, PlanConnection } from "./types";

const ids = () => {
  let n = 0;
  return () => `new${n++}`;
};

/** A splitter `a` into the sink `b`, over two waypoints; `c` beside them. */
function lined(): Plan {
  let p = addNode(emptyPlan, "a", specialKind("prioritySplitter"), 0, 0);
  p = addNode(p, "b", specialKind("sink"), 300, 100);
  p = addNode(p, "c", specialKind("sink"), 300, 300);
  const line: PlanConnection = {
    id: "ab",
    from: { node: "a", port: 0 },
    to: { node: "b", port: 0 },
    part: "",
    waypoints: [
      { x: 100, y: 10 },
      { x: 200, y: 90 },
    ],
  };
  return { ...p, connections: [line] };
}
const points = (p: Plan) => p.connections.map((c) => c.waypoints);

test("orders ports, and leaves the normal order out", () => {
  const plan = lined();
  const swapped = movePort(plan, new Map(), "a", "out", 1, 0);
  expect(swapped.nodes[0].outputOrder).toEqual([1, 0]);
  expect(swapped.connections).toBe(plan.connections);
  const back = movePort(swapped, new Map(), "a", "out", 1, 0);
  expect(back.nodes[0]).not.toHaveProperty("outputOrder");
  expect(movePort(plan, new Map(), "a", "out", 1, 1)).toBe(plan);
  expect(movePort(plan, new Map(), "a", "in", 0, 5)).toBe(plan);
});

test("shows the normal order when the stored one does not fit", () => {
  const node = { ...lined().nodes[0], outputOrder: [2, 0, 1] };
  expect(portOrder(node, "out", 3)).toEqual([2, 0, 1]);
  expect(portOrder(node, "out", 2)).toEqual([0, 1]);
});

test("keeps an outpost's order while ports come and go", () => {
  const kind = specialKind("outpost");
  let p = addNode(emptyPlan, "o", kind, 0, 0);
  for (let i = 0; i < 3; i++) p = addPort(p, "o", "in");
  p = movePort(p, new Map(), "o", "in", 2, 0);
  expect(p.nodes[0].inputOrder).toEqual([2, 0, 1]);
  expect(addPort(p, "o", "in").nodes[0].inputOrder).toEqual([2, 0, 1, 3]);
  expect(removePort(p, new Map(), "o", "in", 0).nodes[0].inputOrder).toEqual([
    1, 0,
  ]);
  expect(removePort(p, new Map(), "o", "in", 2).nodes[0]).not.toHaveProperty(
    "inputOrder",
  );
});

test("copies waypoints and port orders, shifted with the machines", () => {
  const plan = movePort(lined(), new Map(), "a", "out", 1, 0);
  const text = copyText(plan, new Set(["a", "b"]))!;
  const pasted = pasteText(plan, text, { x: -50, y: 500 }, ids())!.plan;
  expect(pasted.nodes[pasted.nodes.length - 2].outputOrder).toEqual([1, 0]);
  expect(points(pasted)[1]).toEqual([
    { x: 50, y: 510 },
    { x: 150, y: 590 },
  ]);
});

test("pastes waypoints inside a copied outpost where they were", () => {
  const grouped = groupNodes(lined(), new Set(["a", "b"]), "o", ids());
  expect(points(grouped)).toEqual(points(lined()));
  const text = copyText(grouped, new Set(["o"]))!;
  const pasted = pasteText(grouped, text, { x: 900, y: 900 }, ids())!.plan;
  expect(points(pasted)[1]).toEqual(points(lined())[0]);
});

test("keeps the waypoints of a crossing line outside the new outpost", () => {
  for (const chosen of ["a", "b"]) {
    const p = groupNodes(lined(), new Set([chosen]), "o", ids());
    const outer = p.connections.filter((c) => !c.from.inside && !c.to.inside);
    expect(outer.map((c) => c.waypoints)).toEqual(points(lined()));
    expect(p.connections.filter((c) => c.waypoints)).toHaveLength(1);
  }
});

test("refuses a pasted order or waypoint that could not be saved", () => {
  const plan = lined();
  const text = copyText(plan, new Set(["a", "b"]))!;
  const paste = (from: string, to: string) =>
    pasteText(plan, text.replace(from, to), { x: 0, y: 0 }, ids());
  expect(paste('"x":100', '"x":"100"')).toBeNull();
  expect(paste('"limit":""', '"limit":"","outputOrder":[0,0]')).toBeNull();
  expect(paste('"limit":""', '"limit":"","outputOrder":[0]')).toBeNull();
  expect(paste('"limit":""', '"limit":"","outputOrder":[1,0]')).not.toBeNull();
});

const to = (p: Plan, ...names: string[]) =>
  moveNodes(
    p,
    p.nodes
      .filter((n) => names.includes(n.id))
      .map((n) => ({ id: n.id, position: { x: n.x + 10, y: n.y - 20 } })),
  );

test("moves waypoints only when both ends move", () => {
  const plan = lined();
  expect(points(to(plan, "a"))).toEqual(points(plan));
  expect(points(to(plan, "b", "c"))).toEqual(points(plan));
  expect(points(to(plan, "a", "b"))).toEqual([
    [
      { x: 110, y: -10 },
      { x: 210, y: 70 },
    ],
  ]);
  expect(moveNodes(plan, [{ id: "a", position: { x: 0, y: 0 } }])).toBe(plan);
});

test("leaves inner waypoints when the outpost around them moves", () => {
  const through = { node: "o", port: 0, inside: true as const };
  let p = addNode(emptyPlan, "o", specialKind("outpost"), 0, 0);
  const waypoints = [{ x: 5, y: 5 }];
  p = {
    ...p,
    connections: [{ id: "c", from: through, to: through, part: "", waypoints }],
  };
  expect(points(to(p, "o"))).toEqual([waypoints]);
});

test("adds, moves and removes waypoints", () => {
  const spot = { at: { x: 150, y: 50 }, target: { x: 300, y: 112 } };
  const bare = removeWaypoint(removeWaypoint(lined(), "ab", 0), "ab", 0);
  expect(bare.connections[0]).not.toHaveProperty("waypoints");

  const one = addWaypoint(bare, "ab", null, spot);
  expect(points(one)).toEqual([[{ x: 150, y: 50 }]]);
  // Right after it, towards the next one.
  const two = addWaypoint(one, "ab", 0, { ...spot, target: { x: 350, y: 50 } });
  expect(points(two)[0]).toEqual([
    { x: 150, y: 50 },
    { x: 190, y: 50 },
  ]);
  const between = addWaypoint(lined(), "ab", 0, spot);
  expect(points(between)[0]![2]).toEqual({ x: 200, y: 90 });
  expect(points(between)[0]).toHaveLength(3);
  // A coarse grid would put the new one on top of the old.
  const coarse = addWaypoint(
    one,
    "ab",
    0,
    spot,
    () => ({ x: 150, y: 50 }),
    200,
  );
  expect(points(coarse)[0]![1]).toEqual({ x: 350, y: 50 });

  expect(setWaypoint(one, "ab", 0, { x: 150, y: 50 })).toBe(one);
  expect(points(setWaypoint(one, "ab", 0, { x: 1, y: 2 }))).toEqual([
    [{ x: 1, y: 2 }],
  ]);
  expect(removeWaypoint(one, "ab", 4)).toBe(one);
});

test("aligns a waypoint the shortest way onto its neighbours' line", () => {
  const source = { x: 0, y: 0 };
  const target = { x: 300, y: 0 };
  const flat = alignWaypoint(lined(), "ab", 0, source, { x: 200, y: 90 });
  // Between the source and (200, 90): up and down is shorter than sideways.
  expect(points(flat)[0]![0]).toEqual({ x: 100, y: 45 });
  const one = removeWaypoint(lined(), "ab", 1);
  expect(points(alignWaypoint(one, "ab", 0, source, target))[0]).toEqual([
    { x: 100, y: 0 },
  ]);
  const upright = alignWaypoint(one, "ab", 0, source, { x: 0, y: 500 });
  expect(points(upright)[0]).toEqual([{ x: 0, y: 10 }]);
  const done = alignWaypoint(one, "ab", 0, source, target);
  expect(alignWaypoint(done, "ab", 0, source, target)).toBe(done);
});

const grid = { on: true, x: 25, y: 10 };
const places = (p: Plan) => p.nodes.map((n) => [n.x, n.y]);
const push = (p: Plan, names: string[], x: number, y: number) =>
  p.nodes
    .filter((n) => names.includes(n.id))
    .map((n) => ({ id: n.id, position: { x: n.x + x, y: n.y + y } }));

test("rounds to the grid, below zero too", () => {
  expect(onGrid({ x: -38, y: -4 }, grid)).toEqual({ x: -50, y: 0 });
  expect(onGrid({ x: -37, y: -6 }, grid)).toEqual({ x: -25, y: -10 });
  expect(Object.is(onGrid({ x: -3, y: -3 }, grid).x, 0)).toBe(true);
});

test("snaps a dragged selection as a whole, by the machine under the mouse", () => {
  // Off the grid, and left of and above its origin.
  const start = moveNodes(lined(), [
    { id: "a", position: { x: -113, y: -47 } },
    { id: "b", position: { x: -40, y: 3 } },
  ]);
  const moves = push(start, ["a", "b"], 2, -2);
  const byB = dragNodes(start, moves, grid, "b");
  expect(places(byB).slice(0, 2)).toEqual([
    [-123, -50],
    [-50, 0],
  ]);
  const byA = dragNodes(start, moves, grid, "a");
  expect(places(byA).slice(0, 2)).toEqual([
    [-100, -50],
    [-27, 0],
  ]);
  // Both ends moved alike, so the waypoints did too.
  expect(points(byB)[0]![0]).toEqual({
    x: points(start)[0]![0].x - 10,
    y: points(start)[0]![0].y - 3,
  });
  expect(places(dragNodes(start, moves, { ...grid, on: false }, "a"))).toEqual(
    places(moveNodes(start, moves)),
  );
});

test("steps a grid line with the arrow keys, either way", () => {
  const start = moveNodes(lined(), [{ id: "a", position: { x: 25, y: 0 } }]);
  const step = (x: number, y: number) =>
    places(dragNodes(start, push(start, ["a"], x, y), grid, null))[0];
  expect(step(5, 0)).toEqual([50, 0]);
  expect(step(-5, 0)).toEqual([0, 0]);
  expect(step(0, -5)).toEqual([25, -10]);
  expect(step(20, 0)).toEqual([50, 0]);
});

test("snaps what was just put down by the first of it", () => {
  const start = moveNodes(lined(), [{ id: "b", position: { x: 309, y: 101 } }]);
  expect(places(settle(start, ["b"], grid))[1]).toEqual([300, 100]);
  expect(settle(start, ["b"], { ...grid, on: false })).toBe(start);
});

test("applies a grid to everything, the current outpost or the selected", () => {
  const off = { on: false, x: 100, y: 100 };
  let plan = addNode(lined(), "o", specialKind("outpost"), 40, 40);
  plan = addNode(plan, "in", specialKind("sink"), 40, 60, "o");
  const view = { level: "o", selected: new Set(["b"]) };
  const machines = (scope: "everything" | "outpost" | "selected") =>
    places(snapMachines(plan, off, scope, view)).slice(3);
  expect(machines("everything")).toEqual([
    [0, 0],
    [0, 100],
  ]);
  expect(machines("outpost")).toEqual([
    [40, 40],
    [0, 100],
  ]);
  expect(snapMachines(plan, off, "selected", view)).toBe(plan);

  const waypoints = (scope: "everything" | "outpost" | "selected") =>
    snapWaypoints(plan, off, scope, view);
  const rounded = [
    [
      { x: 100, y: 0 },
      { x: 200, y: 100 },
    ],
  ];
  expect(points(waypoints("everything"))).toEqual(rounded);
  expect(points(waypoints("selected"))).toEqual(rounded);
  expect(waypoints("outpost")).toBe(plan);
  expect(
    snapWaypoints(plan, off, "selected", { ...view, selected: new Set() }),
  ).toBe(plan);
});

test("knows how far the waypoints of a canvas reach", () => {
  expect(waypointReach(lined(), null)).toEqual({ left: 100, right: 200 });
  expect(waypointReach(lined(), "o")).toEqual({
    left: Infinity,
    right: -Infinity,
  });
});
