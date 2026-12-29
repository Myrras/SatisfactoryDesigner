import { getBezierPath, Position } from "@xyflow/react";
import { expect, test } from "vitest";

import { curvePath, LOOP, route2d, routeDirect } from "../lib/route";
import { boxOf, extentOf, spreadOf, toPlan, toView } from "../lib/view";
import {
  addPort,
  portCount,
  portOrder,
  portSide,
  specialKind,
  type Recipes,
  type Side,
} from "./operations";
import { tidy as tidyWith, type Sizes } from "./tidy";
import type {
  NodeKind,
  Plan,
  PlanConnection,
  PlanNode,
  Point,
  PortRef,
} from "./types";

const off = { on: false, x: 10, y: 10 };
const loose = { machines: off, waypoints: off };

/** `2>1` takes two parts and makes one. */
const recipes: Recipes = new Map(
  [0, 1, 2, 3, 4].flatMap((i) =>
    [0, 1, 2].map((o) => {
      const parts = (n: number) =>
        Array.from({ length: n }, () => ({ part: "Ore", perMinute: "1" }));
      const recipe = { name: `${i}>${o}`, inputs: parts(i), outputs: parts(o) };
      const press = { machine: "Press", machineIcon: "Press" };
      return [recipe.name, { ...recipe, ...press, alternate: false }];
    }),
  ),
);
const machine = (recipe: string): NodeKind => ({ type: "recipe", recipe });
const node = (
  id: string,
  kind: NodeKind | string,
  x = 0,
  y = 0,
  parent: string | null = null,
): PlanNode => ({
  id,
  parent,
  x,
  y,
  limit: "",
  kind: typeof kind === "string" ? machine(kind) : kind,
});
/** `a:1` is port 1 of `a`; `^a` the inner face of outpost `a`. */
const line = (from: string, to: string): PlanConnection => {
  const end = (text: string) => {
    const [id, port = "0"] = text.replace("^", "").split(":");
    const inside = text.startsWith("^") && { inside: true as const };
    return { node: id, port: Number(port), ...inside };
  };
  return { id: `${from}-${to}`, from: end(from), to: end(to), part: "Ore" };
};
const planOf = (nodes: PlanNode[], connections: PlanConnection[]): Plan => ({
  version: 1,
  nodes,
  connections,
});
const at = (plan: Plan, id: string) => plan.nodes.find((n) => n.id === id)!;

const ports = ({ kind }: PlanNode, side: Side) =>
  portCount(kind, recipes, side);
const height = (n: PlanNode) =>
  Math.max(54, 12 + 24 * Math.max(ports(n, "in"), ports(n, "out")));
/** Without inputs or outputs it is narrower. */
const width = (n: PlanNode) => (ports(n, "in") && ports(n, "out") ? 96 : 72);

/** What is on the canvas of an outpost, or at the top. */
const on = (plan: Plan, level: string | null) =>
  plan.nodes.filter((n) => n.parent === level);

/** Where a line meets a port: of a machine, or of a panel beside them all. */
function portAt(plan: Plan, ref: PortRef, end: Side): Point {
  const n = at(plan, ref.node);
  const side = portSide(ref, end);
  const count = ports(n, side);
  const place = portOrder(n, side, count).indexOf(ref.port);
  if (ref.inside) {
    const beside = on(plan, n.id);
    const y = Math.min(...beside.map((b) => b.y)) + 28 + 24 * (place + 0.5);
    const xs = beside.map((b) => b.x);
    const x = side === "in" ? Math.min(...xs) - 120 : Math.max(...xs) + 216;
    return { x, y };
  }
  const y = n.y + 2 + ((height(n) - 12) * (place + 0.5)) / count;
  return { x: end === "in" ? n.x : n.x + width(n), y };
}

/** Every line as the straight pieces that it consists of. */
const drawn = (plan: Plan): Point[][] =>
  plan.connections.map((c) => [
    portAt(plan, c.from, "out"),
    ...(c.waypoints ?? []),
    portAt(plan, c.to, "in"),
  ]);

/** Points close together on straight pieces, or on the curves of a path. */
function sampled(line: Point[] | string): Point[] {
  const steps = Array.from({ length: 65 }, (_, i) => i / 64);
  if (typeof line !== "string") {
    return line.slice(1).flatMap((b, i) =>
      steps.map((t) => ({
        x: line[i].x + (b.x - line[i].x) * t,
        y: line[i].y + (b.y - line[i].y) * t,
      })),
    );
  }
  const n = line.match(/-?[\d.]+(e-?\d+)?/g)!.map(Number);
  const points: Point[] = [];
  for (let i = 0; i + 7 < n.length; i += 6) {
    for (const t of steps) {
      const on = (a: number) =>
        n[a] * (1 - t) ** 3 +
        3 * n[a + 2] * (1 - t) ** 2 * t +
        3 * n[a + 4] * (1 - t) * t ** 2 +
        n[a + 6] * t ** 3;
      points.push(toPlan({ x: on(i), y: on(i + 1) }, 1));
    }
  }
  return points;
}

/** As `PartEdge` draws them. */
const STYLES: Record<string, (points: Point[]) => Point[] | string> = {
  direct: (p) => routeDirect(p[0], p[p.length - 1], p.slice(1, -1)),
  "2d": (p) => route2d(p[0], p[p.length - 1], p.slice(1, -1)),
  curves: (p) => {
    const [source, ...rest] = p.map((at) => toView(at, 1));
    const target = rest.pop()!;
    if (rest.length) return curvePath(source, target, rest);
    return getBezierPath({
      sourceX: source.x,
      sourceY: source.y,
      sourcePosition: Position.Right,
      targetX: target.x,
      targetY: target.y,
      targetPosition: Position.Left,
    })[0];
  },
};

/** Lines that run behind a machine; one to its own is drawn around it. */
const behind = (plan: Plan, style: string, level: string | null = null) =>
  drawn(plan).flatMap((points, i) => {
    const { from, to, id } = plan.connections[i];
    if (from.node === to.node && from.inside === to.inside) return [];
    const spots = sampled(STYLES[style](points));
    const [low, high] = [
      Math.min(...spots.map((p) => p.y)),
      Math.max(...spots.map((p) => p.y)),
    ];
    return on(plan, level)
      .filter((n) => n.y < high + 9 && n.y + height(n) > low - 9)
      .filter((n) =>
        spots.some(
          ({ x, y }) =>
            x > n.x + 1 &&
            x < n.x + width(n) - 1 &&
            y > n.y - 3 &&
            y < n.y + height(n) - 5,
        ),
      )
      .map((n) => `${style}: ${id} behind ${n.id}`);
  });

/** Pieces between a panel and what is past the nearest column: those are level. */
const slanted = (plan: Plan, level: string) => {
  const xs = on(plan, level).map((n) => n.x);
  return drawn(plan).filter((points, i) => {
    const { from, to } = plan.connections[i];
    const [a, b] = points;
    const [c, d] = points.slice(-2);
    return (
      (from.inside && b.x > Math.min(...xs) + 150 && Math.abs(a.y - b.y) > 1) ||
      (to.inside && c.x < Math.max(...xs) - 150 && Math.abs(c.y - d.y) > 1)
    );
  });
};

function crossings(plan: Plan): number {
  const side = (a: Point, b: Point, p: Point) =>
    Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
  const cross = (a: Point, b: Point, c: Point, d: Point) =>
    side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
  const pieces = (points: Point[]) =>
    points.slice(1).map((p, i) => [points[i], p] as const);
  const all = drawn(plan).map(pieces);
  let count = 0;
  all.forEach((one, i) =>
    all.slice(i + 1).forEach((two) => {
      for (const [a, b] of one) {
        for (const [c, d] of two) if (cross(a, b, c, d)) count++;
      }
    }),
  );
  return count;
}

const overlapping = (plan: Plan, gap = 0, by = 1) =>
  plan.nodes.filter((a) =>
    plan.nodes.some(
      (b) =>
        a !== b &&
        a.parent === b.parent &&
        Math.abs(a.x - b.x) < 96 * by + gap &&
        a.y < b.y + height(b) * by + gap &&
        b.y < a.y + height(a) * by + gap,
    ),
  );

/** As the app draws them, `by` times as large. */
const sizes = (plan: Plan, by = 1): Sizes => ({
  label: { width: 50 * by, height: 20 * by },
  loop: LOOP * by,
  box: (id) => {
    const [panel, outpost] = id.split(":");
    if (outpost) {
      const count = ports(at(plan, outpost), panel as Side);
      const spots = Array.from(
        { length: count },
        (_, i) => by * (32 + 24 * (i + 0.5)),
      );
      const sides = panel === "in" ? { out: spots } : { in: spots };
      const height = by * (38 + 24 * count);
      const place = { left: 0, top: -4 * by, width: 28 * by, height };
      return { ...place, ports: { in: [], out: [], ...sides } };
    }
    const n = at(plan, id);
    const spots = (side: "in" | "out") => {
      const count = ports(n, side);
      return Array.from(
        { length: count },
        (_, i) => by * (6 + ((height(n) - 12) * (i + 0.5)) / count),
      );
    };
    return {
      left: 0,
      top: -4 * by,
      width: width(n) * by,
      height: height(n) * by,
      ports: { in: spots("in"), out: spots("out") },
    };
  },
});
const tidy = (
  plan: Plan,
  known: Recipes,
  level: string | null,
  grids: typeof loose,
) => tidyWith(plan, known, level, grids, sizes(plan));

/** Numbers that look random, the same every time. */
function dice(seed: number) {
  let n = seed;
  return (sides: number) => {
    n = (n * 48271) % 2147483647;
    return n % sides;
  };
}

/** A messy factory; `circles` also has lines that go back. */
function messy(seed: number, size: number, circles = false): Plan {
  const roll = dice(seed);
  const nodes = Array.from({ length: size }, (_, i) => {
    const kind = i < size / 5 ? "0>1" : `${1 + roll(4)}>${1 + roll(2)}`;
    return node(`n${i}`, kind, roll(1500), roll(900));
  });
  const connections = new Map<string, PlanConnection>();
  nodes.forEach((n, i) => {
    for (let port = 0; port < ports(n, "in"); port++) {
      const from = nodes[circles && !roll(9) ? roll(size) : roll(i)];
      const c = line(
        `${from.id}:${roll(ports(from, "out"))}`,
        `${n.id}:${port}`,
      );
      if (roll(6)) connections.set(c.id, c);
    }
  });
  return planOf(nodes, [...connections.values()]);
}

/** The same inside an outpost, with lines from and to its panels. */
function inOutpost(plan: Plan, seed: number): Plan {
  const roll = dice(seed);
  const outpost = { type: "outpost", title: "", blueprint: false } as const;
  const nodes = plan.nodes.map((n) => ({ ...n, parent: "o" }));
  const lines = new Map<string, PlanConnection>();
  for (let port = 0; port < 3; port++) {
    const taker = nodes[roll(nodes.length)];
    const giver = nodes[roll(nodes.length)];
    if (ports(taker, "in")) {
      const c = line(`^o:${port}`, taker.id);
      lines.set(c.id, c);
    }
    const out = line(giver.id, `^o:${port}`);
    lines.set(out.id, out);
  }
  if (roll(2)) lines.set("through", line("^o:2", "^o:0"));
  return planOf(
    [node("o", { ...outpost, inputs: 3, outputs: 3 }), ...nodes],
    [...plan.connections, ...lines.values()],
  );
}

test("puts machines in the order of the lines and takes crossings away", () => {
  const plan = planOf(
    [
      node("frame", "2>1", 0, 0),
      node("ore", "0>1", 500, 90),
      node("rod", "1>1", 200, 200),
      node("plate", "1>1", 200, 0),
    ],
    [
      line("ore", "rod"),
      line("ore", "plate"),
      line("rod", "frame:0"),
      line("plate", "frame:1"),
    ],
  );
  const next = tidy(plan, recipes, null, loose);
  expect(crossings(next)).toBe(0);
  const xs = ["ore", "rod", "frame"].map((id) => at(next, id).x);
  expect(xs).toEqual([0, 212, 448]);
  expect(at(next, "plate").x).toBe(212);
  // In the middle of the two.
  expect(at(next, "ore").y).toBe((at(next, "plate").y + at(next, "rod").y) / 2);
});

test("leads a long line around the machines between", () => {
  const plan = planOf(
    [
      node("a", "0>1", 0, 0),
      node("b", "1>1", 200, 0),
      node("c", "2>1", 400, 0),
    ],
    [
      line("a", "b"),
      line("b", "c"),
      { ...line("a", "c:1"), waypoints: [{ x: -900, y: 77 }] },
    ],
  );
  const next = tidy(plan, recipes, null, loose);
  const [, , long] = drawn(next);
  const b = at(next, "b");
  for (const { y } of long) {
    expect(y).toBe(long[0].y);
    expect(y).toBeGreaterThan(b.y + height(b));
  }
  // It is straight, so it needs no waypoints of its own.
  expect(next.connections[2]).not.toHaveProperty("waypoints");
});

test("leads a line back below the machines", () => {
  const plan = planOf(
    [node("a", "2>1"), node("b", "1>2"), node("c", "1>1")],
    [line("a", "b"), line("b", "c"), line("c", "a:1"), line("b:1", "b")],
  );
  const next = tidy(plan, recipes, null, loose);
  expect(["a", "b", "c"].map((id) => at(next, id).x)).toEqual([0, 236, 472]);
  const [, , back, self] = next.connections;
  expect(back.waypoints).toHaveLength(2);
  expect(back.waypoints![0].x).toBeGreaterThan(568);
  expect(back.waypoints![1].x).toBeLessThan(0);
  expect(back.waypoints![0].y).toBeGreaterThan(at(next, "b").y + 54);
  expect(self).not.toHaveProperty("waypoints");
});

test("keeps messy factories apart, and has fewer crossings in them", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const plan = messy(seed, 10 + seed, seed % 2 === 0);
    const next = tidy(plan, recipes, null, loose);
    expect(overlapping(next, 30)).toEqual([]);
    for (const style in STYLES) expect(behind(next, style)).toEqual([]);
    expect(crossings(next)).toBeLessThan(crossings(plan) / 2);

    const inner = tidy(inOutpost(plan, seed), recipes, "o", loose);
    expect(overlapping(inner, 30)).toEqual([]);
    for (const style in STYLES) expect(behind(inner, style, "o")).toEqual([]);
  }
}, 30_000);

test("keeps lines level to the panels, that follow the highest machine", () => {
  // Small ones too: a machine can be on one of the panels only.
  for (let seed = 1; seed <= 400; seed++) {
    const plan = inOutpost(messy(seed, 2 + (seed % 6)), seed);
    const next = tidy(plan, recipes, "o", loose);
    expect(slanted(next, "o")).toEqual([]);
  }
});

test.each([6, 10, 25])("leads a line back past %i chains", (count) => {
  const chains = Array.from({ length: count }, (_, i) => i);
  const plan = planOf(
    [
      node("source", "1>1"),
      ...chains.flatMap((i) => [
        node(`ore${i}`, "0>1"),
        ...["a", "b", "c"].map((id) => node(`${id}${i}`, "1>1")),
      ]),
    ],
    [
      ...chains.flatMap((i) => [
        line(`ore${i}`, "source"),
        line("source", `a${i}`),
        line(`a${i}`, `b${i}`),
        line(`b${i}`, `c${i}`),
      ]),
      line("a0", "source"),
    ],
  );
  const next = tidy(plan, recipes, null, loose);
  for (const style in STYLES) expect(behind(next, style)).toEqual([]);
});

test("leads lines out past a machine that is wider", () => {
  const sinks = Array.from({ length: 30 }, (_, i) => `s${i}`);
  const plan = planOf(
    [
      node("deep", "0>1"),
      node("first", "1>1"),
      node("ore", "0>1"),
      node("last", "1>0"),
      ...sinks.map((id) => node(id, "1>0")),
    ],
    [
      line("deep", "first"),
      ...sinks.flatMap((id) => [line("first", id), line("ore", id)]),
      line("first", "last"),
      line("ore", "last"),
    ],
  );
  // On a coarse grid the narrow one cannot end where the wide one does.
  for (const x of [10, 70]) {
    const machines = { on: x > 10, x, y: 10 };
    const next = tidy(plan, recipes, null, { machines, waypoints: off });
    expect(at(next, "ore").x + 72).toBe(
      at(next, "first").x + 96 - (x > 10 ? 24 : 0),
    );
    for (const style in STYLES) expect(behind(next, style)).toEqual([]);
  }
});

test("changes nothing the second time, wherever the machines were", () => {
  const coarse = { on: true, x: 70, y: 50 };
  const fine = { on: true, x: 10, y: 10 };
  for (let seed = 1; seed <= 60; seed++) {
    const plan = messy(seed, 5 + (seed % 40), seed % 2 === 0);
    const inner = inOutpost(plan, seed);
    const grids = [
      loose,
      { machines: fine, waypoints: fine },
      { machines: coarse, waypoints: fine },
    ][seed % 3];
    const next = tidy(plan, recipes, null, grids);
    expect(tidy(next, recipes, null, grids)).toBe(next);
    const within = tidy(inner, recipes, "o", grids);
    expect(tidy(within, recipes, "o", grids)).toBe(within);
  }
  const nothing = planOf([], []);
  expect(tidy(nothing, recipes, null, loose)).toBe(nothing);
}, 30_000);

test("leads a line from panel to panel past loose machines", () => {
  const kind = { ...specialKind("outpost"), inputs: 2, outputs: 2 } as NodeKind;
  const plan = planOf(
    [
      node("o", kind),
      ...["a", "b", "c"].map((id) => node(id, "1>1", 0, 0, "o")),
    ],
    [line("^o:0", "^o:1"), line("^o:1", "^o:0")],
  );
  const next = tidy(plan, recipes, "o", loose);
  expect(next.connections.every((c) => c.waypoints?.length === 2)).toBe(true);
  for (const style in STYLES) expect(behind(next, style, "o")).toEqual([]);
  expect(tidy(next, recipes, "o", loose)).toBe(next);
});

test("puts everything on the grid, however coarse", () => {
  const machines = { on: true, x: 70, y: 50 };
  const waypoints = { on: true, x: 30, y: 20 };
  const next = tidy(messy(4, 30, true), recipes, null, { machines, waypoints });
  expect(next.nodes.every((n) => !(n.x % 70) && !(n.y % 50))).toBe(true);
  const points = next.connections.flatMap((c) => c.waypoints ?? []);
  expect(points.length).toBeGreaterThan(0);
  expect(points.every((p) => !(p.x % 30) && !(p.y % 20))).toBe(true);
  expect(overlapping(next, 30)).toEqual([]);
});

test("makes room for larger machines and labels", () => {
  const plan = messy(6, 30, true);
  const next = tidyWith(plan, recipes, null, loose, sizes(plan, 1.7));
  expect(overlapping(next, 30, 1.7)).toEqual([]);
  // Unmeasured, as those of a friend can be, it still works.
  const bare = { label: { width: 0, height: 0 }, loop: LOOP, box: () => null };
  const blind = tidyWith(plan, recipes, null, loose, bare);
  expect(blind.nodes.every((n) => Number.isFinite(n.x + n.y))).toBe(true);
});

test("leaves room for machines of any size, so that the canvas needs no spread", () => {
  const plan = messy(6, 30, true);
  for (const size of [0.9, 1.2, 2.1]) {
    const shape = (n: PlanNode) =>
      boxOf(n.kind.type, ports(n, "in"), ports(n, "out"));
    const box = (id: string) => {
      const n = at(plan, id);
      const counts = { in: ports(n, "in"), out: ports(n, "out") };
      return extentOf(shape(n), counts, size);
    };
    const drawn = { ...sizes(plan, size), box };
    const next = tidyWith(plan, recipes, null, loose, drawn);
    const machines = next.nodes.map((n) => ({ at: n, box: shape(n) }));
    const waypoints = next.connections.flatMap((c) => c.waypoints ?? []);
    expect(waypoints).not.toEqual([]);
    expect(spreadOf(machines, waypoints, size)).toBe(1);
    expect(tidyWith(next, recipes, null, loose, drawn)).toBe(next);
  }
});

test("changes one canvas only, along the ports of its outpost", () => {
  let plan = planOf(
    [
      node("o", specialKind("outpost"), 40, 40),
      node("top", "0>1", 45, 45),
      node("low", "1>1", 0, 0, "o"),
      node("high", "1>1", 0, 300, "o"),
      node("deep", "1>1", 0, 0, "p"),
      node("p", specialKind("outpost"), 7, 7, "o"),
    ],
    [],
  );
  for (const side of ["in", "in", "out"] as const) {
    plan = addPort(plan, "o", side);
  }
  const lines = [
    line("^o:0", "high"),
    line("^o:1", "low"),
    line("low", "^o:0"),
  ];
  plan = { ...plan, connections: lines };
  const next = tidy(plan, recipes, "o", loose);
  for (const id of ["o", "top", "deep"]) {
    expect(at(next, id)).toBe(at(plan, id));
  }
  expect(at(next, "high").y).toBeLessThan(at(next, "low").y);
  expect(at(next, "high").x).toBe(at(next, "low").x);
  // What is loose goes below.
  expect(at(next, "p").y).toBeGreaterThan(at(next, "low").y + 54);
});

test("leaves the ports of what is no recipe in their order", () => {
  const plan = planOf(
    [
      node("s", specialKind("prioritySplitter")),
      node("a", specialKind("sink"), 300, 300),
      node("b", specialKind("sink"), 300, 0),
    ],
    [line("s:0", "a"), line("s:1", "b")],
  );
  const next = tidy(plan, recipes, null, loose);
  expect(at(next, "s")).not.toHaveProperty("outputOrder");
  expect(at(next, "a").y).toBeLessThan(at(next, "b").y);
});

test("keeps the ports of a recipe that the game data lacks", () => {
  const plan = planOf(
    [
      node("a", "0>1"),
      ...["b", "c"].map((id) => ({
        ...node(id, "gone"),
        inputOrder: [1, 0, 2],
      })),
    ],
    [line("a", "b:1"), line("a", "b:7")],
  );
  const next = tidy(plan, recipes, null, loose);
  expect(at(next, "b").x).toBe(212);
  for (const id of ["b", "c"]) {
    expect(at(next, id).inputOrder).toEqual([1, 0, 2]);
  }
  // They are drawn by number, so what goes to the first goes above.
  const two = planOf(
    [node("low", "0>1"), node("high", "0>1"), node("b", "gone")],
    [line("low", "b:7"), line("high", "b:1")],
  );
  const placed = tidy(two, recipes, null, loose);
  expect(at(placed, "high").y).toBeLessThan(at(placed, "low").y);
});
