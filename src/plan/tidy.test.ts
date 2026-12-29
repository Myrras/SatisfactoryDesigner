import { expect, test } from "vitest";

import { addPort, portOrder, specialKind, type Recipes } from "./operations";
import { tidy as tidyWith, type Sizes } from "./tidy";
import type { NodeKind, Plan, PlanConnection, PlanNode, Point } from "./types";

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

const ports = ({ kind }: PlanNode, side: "in" | "out") =>
  kind.type === "recipe"
    ? Number(kind.recipe.split(">")[side === "in" ? 0 : 1])
    : 1;
const height = (n: PlanNode) =>
  Math.max(54, 12 + 24 * Math.max(ports(n, "in"), ports(n, "out")));

/** Every line as the straight pieces that it consists of. */
function drawn(plan: Plan): Point[][] {
  const end = (id: string, side: "in" | "out", port: number) => {
    const n = at(plan, id);
    const count = ports(n, side);
    const place = portOrder(n, side, count).indexOf(port);
    const y = n.y + 2 + ((height(n) - 12) * (place + 0.5)) / count;
    return { x: side === "in" ? n.x : n.x + 96, y };
  };
  return plan.connections.map((c) => [
    end(c.from.node, "out", c.from.port),
    ...(c.waypoints ?? []),
    end(c.to.node, "in", c.to.port),
  ]);
}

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
  box: (id) => {
    const n = plan.nodes.find((each) => each.id === id);
    if (!n) return null;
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
      width: 96 * by,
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

/** Lines that run behind a machine; one to its own is drawn around it. */
const behind = (plan: Plan) =>
  drawn(plan).flatMap((points, i) =>
    points.slice(1).flatMap((b, j) => {
      const { from, to } = plan.connections[i];
      if (from.node === to.node) return [];
      const a = points[j];
      const hit = plan.nodes.find((n) => {
        const left = Math.max(Math.min(a.x, b.x), n.x);
        const right = Math.min(Math.max(a.x, b.x), n.x + 96);
        if (left >= right) return false;
        const y = (x: number) => a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
        const [top, bottom] = [y(left), y(right)].sort((p, q) => p - q);
        return bottom > n.y && top < n.y + height(n);
      });
      return hit ? [`${plan.connections[i].id} ${hit.id}`] : [];
    }),
  );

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
  expect(xs).toEqual([0, 236, 472]);
  expect(at(next, "plate").x).toBe(236);
  // The highest stays the highest, so the ports of the frame change places.
  expect(at(next, "plate").y).toBeLessThan(at(next, "rod").y);
  expect(at(next, "frame").inputOrder).toEqual([1, 0]);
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
    expect(behind(next)).toEqual([]);
    expect(crossings(next)).toBeLessThan(crossings(plan) / 2);
  }
});

test("changes nothing the second time", () => {
  const next = tidy(messy(3, 14), recipes, null, loose);
  expect(tidy(next, recipes, null, loose)).toBe(next);
  expect(tidy(planOf([], []), recipes, null, loose).nodes).toEqual([]);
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
  const bare = { label: { width: 0, height: 0 }, box: () => null };
  const blind = tidyWith(plan, recipes, null, loose, bare);
  expect(blind.nodes.every((n) => Number.isFinite(n.x + n.y))).toBe(true);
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
    [node("a", "0>1"), { ...node("b", "gone"), inputOrder: [1, 0, 2] }],
    [line("a", "b:1"), line("a", "b:7")],
  );
  const next = tidy(plan, recipes, null, loose);
  expect(at(next, "b").x).toBe(236);
  expect(at(next, "b").inputOrder).toEqual([1, 0, 2]);
});
