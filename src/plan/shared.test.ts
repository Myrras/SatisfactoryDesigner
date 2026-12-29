import { expect, test } from "vitest";
import * as Y from "yjs";

import { toggleBuilt } from "./build";
import { moveNodes, setWaypoint } from "./layout";
import {
  addNode,
  addPort,
  connect,
  disconnect,
  groupNodes,
  movePort,
  patchOutpost,
  removeNodes,
  removePort,
  setLimit,
  specialKind,
} from "./operations";
import { readPlan, SharedPlan } from "./shared";
import type { NodeKind, Plan, PlanNode } from "./types";

const node = (id: string, kind: NodeKind, parent: string | null = null) => ({
  id,
  parent,
  x: 0,
  y: 0,
  limit: "",
  kind,
});
const line = (id: string, from: string, to: string, part = "Ore") => ({
  id,
  from: { node: from, port: 0 },
  to: { node: to, port: 0 },
  part,
});
const hall: NodeKind = {
  type: "outpost",
  title: "Hall",
  blueprint: false,
  inputs: 2,
  outputs: 1,
};
const plan: Plan = {
  version: 1,
  nodes: [
    node("mine", { type: "recipe", recipe: "Ore" }),
    node("belt", { type: "splurger" }),
    node("hall", hall),
    node("sink", { type: "sink" }, "hall"),
    node("box", { type: "storage", mode: "full" }),
  ],
  connections: [
    line("a", "mine", "belt"),
    line("b", "belt", "hall"),
    {
      ...line("c", "hall", "sink"),
      from: { node: "hall", port: 0, inside: true },
    },
  ],
};
const recipes = new Map();

/** Two sides with the same factory, that hear of each other in `sync`. */
function pair(start = plan) {
  const [a, b] = [new SharedPlan(start), new SharedPlan()];
  const sync = () => {
    const [x, y] = [a.doc, b.doc];
    const forB = Y.encodeStateAsUpdate(x, Y.encodeStateVector(y));
    Y.applyUpdate(x, Y.encodeStateAsUpdate(y, Y.encodeStateVector(x)));
    Y.applyUpdate(y, forB);
    const [one, other] = [a.read(), b.read()];
    expect(other).toEqual(one);
    check(one);
    return one;
  };
  sync();
  const change = (side: SharedPlan, by: (plan: Plan) => Plan) => {
    side.history.stopCapturing();
    side.write(by(side.read()));
  };
  return {
    a: (by: (plan: Plan) => Plan) => change(a, by),
    b: (by: (plan: Plan) => Plan) => change(b, by),
    undo: (side: "a" | "b") => ({ a, b })[side].history.undo(),
    sync,
  };
}

/** As `Plan::validate` in the backend. */
function check({ nodes, connections }: Plan) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  expect(byId.size).toBe(nodes.length);
  for (const n of nodes) {
    let depth = 0;
    for (let at = n.parent; at !== null; at = byId.get(at)!.parent) {
      expect(byId.get(at)?.kind.type).toBe("outpost");
      expect(depth++).toBeLessThan(nodes.length);
    }
    for (const order of [n.inputOrder, n.outputOrder]) {
      if (order) expect([...order].sort()).toEqual([...order.keys()]);
    }
    if (n.kind.type !== "outpost") continue;
    const { inputs, outputs } = n.kind;
    expect(n.inputOrder?.length ?? inputs).toBe(inputs);
    expect(n.outputOrder?.length ?? outputs).toBe(outputs);
  }
  for (const { from, to } of connections) {
    const canvas = [from, to].map((end) =>
      end.inside ? end.node : byId.get(end.node)!.parent,
    );
    expect(canvas[0]).toBe(canvas[1]);
    for (const [end, isTo] of [
      [from, false],
      [to, true],
    ] as const) {
      const { kind } = byId.get(end.node)!;
      if (kind.type !== "outpost") continue;
      const isInput = isTo !== !!end.inside;
      expect(end.port).toBeLessThan(isInput ? kind.inputs : kind.outputs);
    }
  }
}

const find = (p: Plan, id: string) => p.nodes.find((n) => n.id === id)!;
const at = (id: string, x: number) => (p: Plan) =>
  moveNodes(p, [{ id, position: { x, y: 0 } }]);

test("keeps every field, and the order", () => {
  const full: Plan = {
    version: 1,
    multipliers: { input: "2", spaceElevator: "1/2" },
    nodes: [
      {
        ...node("z", { type: "recipe", recipe: "Ore" }),
        x: -1.5,
        limit: "1 1/5",
        inputOrder: [1, 0],
        ppm: false,
        machine: "Miner Mk.3",
        capacity: "Pure",
        clock: "250",
        shards: 2,
        title: "North",
        autoRound: false,
        built: true,
      },
      { ...node("a", hall), inputOrder: [1, 0] },
    ],
    connections: [
      { ...line("k", "z", "a"), waypoints: [{ x: 1, y: 2.5 }], built: true },
    ],
  };
  expect(new SharedPlan(full).read()).toEqual(full);
  expect(pair(full).sync()).toEqual(full);
});

test("keeps changes to different fields of the same things", () => {
  const { a, b, sync } = pair();
  a((p) => setLimit(at("mine", 40)(p), "mine", "60"));
  b((p) => toggleBuilt(p, "node", "mine"));
  a((p) => setWaypoint(p, "a", 0, { x: 5, y: 6 }));
  b((p) => toggleBuilt(p, "connection", "a"));
  a((p) => patchOutpost(p, "hall", { title: "Smelters" }));
  b((p) => movePort(p, recipes, "hall", "in", 0, 1));
  b((p) => addPort(p, "hall", "out"));
  a((p) => ({ ...p, multipliers: { input: "2" } }));
  b((p) => ({ ...p, multipliers: { power: "3" } }));
  const merged = sync();
  expect(find(merged, "mine")).toMatchObject({
    x: 40,
    limit: "60",
    built: true,
  });
  expect(merged.connections[0]).toMatchObject({
    waypoints: [{ x: 5, y: 6 }],
    built: true,
  });
  expect(find(merged, "hall")).toMatchObject({
    inputOrder: [1, 0],
    kind: { title: "Smelters", outputs: 2 },
  });
  expect(merged.multipliers).toEqual({ input: "2", power: "3" });
});

test("agrees on one of two values for the same field", () => {
  const { a, b, sync } = pair();
  a((p) => setLimit(p, "mine", "1"));
  b((p) => setLimit(p, "mine", "2"));
  expect(["1", "2"]).toContain(find(sync(), "mine").limit);
});

test("has everything that both sides add", () => {
  const { a, b, sync } = pair();
  a((p) => addNode(p, "one", specialKind("sink"), 1, 1));
  b((p) => addNode(p, "two", specialKind("sink"), 2, 2));
  expect(
    sync()
      .nodes.slice(-2)
      .map((n) => n.id),
  ).toEqual(["one", "two"]);
});

test("drops a line to a machine the friend deleted, until that is undone", () => {
  const { a, b, sync, undo } = pair();
  a((p) => removeNodes(p, recipes, new Set(["box"])));
  b((p) =>
    connect(
      p,
      recipes,
      "d",
      { node: "belt", port: 0 },
      { node: "box", port: 0 },
    ),
  );
  expect(sync().connections.map((c) => c.id)).toEqual(["a", "b", "c"]);
  undo("a");
  expect(sync().connections.map((c) => c.id)).toEqual(["a", "b", "c", "d"]);
});

test("moves up what a friend put in a deleted outpost", () => {
  const { a, b, sync, undo } = pair();
  a((p) => removeNodes(p, recipes, new Set(["hall"])));
  b((p) => addNode(p, "new", specialKind("sink"), 7, 8, "hall"));
  expect(find(sync(), "new")).toMatchObject({ parent: null, x: 7 });
  undo("a");
  expect(find(sync(), "new").parent).toBe("hall");
});

test("gives an outpost the ports that its lines need", () => {
  const { a, b, sync } = pair();
  a((p) => removePort(p, recipes, "hall", "in", 1));
  b((p) => {
    const more = movePort(
      addPort(p, "hall", "in"),
      recipes,
      "hall",
      "in",
      2,
      0,
    );
    const to = { node: "hall", port: 2 };
    return connect(more, recipes, "d", { node: "belt", port: 0 }, to);
  });
  const merged = sync();
  expect(merged.connections.map((c) => c.id)).toContain("d");
  expect(find(merged, "hall").kind).toMatchObject({ inputs: 3 });
  expect(find(merged, "hall").inputOrder).toHaveLength(3);
});

test("fits the order of ports to their number", () => {
  const { a, b, sync } = pair();
  a((p) => addPort(p, "hall", "in"));
  b((p) => movePort(p, recipes, "hall", "in", 0, 1));
  expect(find(sync(), "hall").inputOrder).toEqual([1, 0, 2]);
  a((p) => removePort(p, recipes, "hall", "in", 2));
  b((p) => movePort(p, recipes, "hall", "in", 2, 0));
  expect(find(sync(), "hall").inputOrder).toEqual([1, 0]);
});

test("stays valid when both sides group the same machines", () => {
  const { a, b, sync } = pair();
  for (const [side, id] of [
    [a, "x"],
    [b, "y"],
  ] as const) {
    let n = 0;
    side((p) =>
      groupNodes(p, new Set(["belt", "box"]), id, () => `${id}${n++}`),
    );
  }
  const merged = sync();
  expect(["x", "y"]).toContain(find(merged, "belt").parent);
  expect(find(merged, "belt").parent).toBe(find(merged, "box").parent);
});

test("undoes only what was done on this side, step by step", () => {
  const { a, b, sync, undo } = pair();
  a(at("mine", 10));
  a((p) => setLimit(p, "mine", "3"));
  sync();
  b((p) => setLimit(at("belt", 20)(p), "mine", "9"));
  sync();
  // The friend has typed over the limit, so there only is the move to undo.
  undo("a");
  let now = sync();
  expect(find(now, "mine")).toMatchObject({ x: 0, limit: "9" });
  expect(find(now, "belt").x).toBe(20);
  undo("b");
  now = sync();
  expect(find(now, "belt").x).toBe(0);
  expect(find(now, "mine").limit).toBe("3");
});

test("undoes a deletion with all that was in it", () => {
  const { a, b, sync, undo } = pair();
  a((p) => removeNodes(p, recipes, new Set(["hall"])));
  sync();
  b((p) => disconnect(p, recipes, "a"));
  undo("a");
  const now = sync();
  expect(now.nodes).toEqual(plan.nodes);
  expect(now.connections).toEqual(plan.connections.slice(1));
});

test("makes a valid plan of whatever a friend sends", () => {
  const { doc, ...shared } = new SharedPlan(plan);
  expect(shared).toBeTruthy();
  const nodes = doc.getMap("nodes");
  const put = (id: string, fields: object) =>
    nodes.set(id, new Y.Map(Object.entries(fields)));
  const good = { parent: null, x: 0, y: 0, limit: "", "kind.type": "sink" };
  const outpost = {
    ...good,
    "kind.type": "outpost",
    "kind.title": "",
    "kind.inputs": 1,
    "kind.outputs": 0,
  };
  put("good", { ...good, extra: 1, toString: "x", clock: 5, built: "yes" });
  put("far", { ...good, x: Infinity });
  put("text", { ...good, x: "1" });
  put("long", { ...good, limit: "9".repeat(2000) });
  put("kind", { ...good, "kind.type": "constructor" });
  put("ports", { ...outpost, "kind.inputs": 4e9 });
  put("order", { ...good, inputOrder: [3, 3, -1] });
  put("self", { ...outpost, parent: "self" });
  put("round", { ...outpost, parent: "about" });
  put("about", { ...outpost, parent: "round" });
  put("within", { ...good, parent: "mine" });
  nodes.set("bare", 5);
  nodes.set("", new Y.Map(Object.entries(good)));
  const lines = doc.getMap("connections");
  for (const [id, to] of Object.entries({
    huge: { node: "hall", port: 4e9 },
    minus: { node: "hall", port: -1 },
    outside: { node: "sink", port: 0 },
    inside: { node: "mine", port: 0, inside: true },
    second: { node: "belt", port: 1 },
    none: null,
  })) {
    const from = { node: "mine", port: 0 };
    lines.set(id, new Y.Map(Object.entries({ from, to, part: "" })));
  }
  const now = readPlan(doc);
  check(now);
  expect(now.connections).toEqual(plan.connections);
  const known = plan.nodes.map((n) => n.id);
  const added = now.nodes.map((n) => n.id).filter((id) => !known.includes(id));
  expect(added.sort()).toEqual(
    ["about", "good", "order", "round", "self", "within"].sort(),
  );
  expect(find(now, "good")).toEqual(node("good", { type: "sink" }));
});

test("stays valid and the same on both sides, whatever they do", () => {
  // Always the same numbers, so that a failure can be repeated.
  let seed = 7;
  const random = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const any = <T>(from: T[]): T | undefined => from[random(from.length)];
  let ids = 0;
  const newId = () => `n${ids++}`;
  const port = (n?: PlanNode, inside?: true) => ({
    node: n?.id ?? "",
    port: random(3),
    ...(inside && { inside }),
  });
  const steps: ((p: Plan) => Plan)[] = [
    (p) => {
      const outposts = p.nodes.filter((n) => n.kind.type === "outpost");
      const type = any(["sink", "outpost", "splurger", "storage"] as const)!;
      const parent = random(2) ? (any(outposts)?.id ?? null) : null;
      return addNode(p, newId(), specialKind(type), random(99), 0, parent);
    },
    (p) => removeNodes(p, recipes, new Set([any(p.nodes)?.id ?? ""])),
    (p) => at(any(p.nodes)?.id ?? "", random(99))(p),
    (p) => addPort(p, any(p.nodes)?.id ?? "", any(["in", "out"] as const)!),
    (p) => {
      const n = any(p.nodes);
      const count = n?.kind.type === "outpost" ? n.kind.inputs : 0;
      return count ? removePort(p, recipes, n!.id, "in", random(count)) : p;
    },
    (p) =>
      movePort(p, recipes, any(p.nodes)?.id ?? "", "in", random(3), random(3)),
    (p) => {
      const beside = any(p.nodes);
      const same = p.nodes.filter((n) => n.parent === beside?.parent);
      return connect(p, recipes, newId(), port(beside), port(any(same)));
    },
    (p) => {
      const inner = any(p.nodes.filter((n) => n.parent !== null));
      const around = p.nodes.find((n) => n.id === inner?.parent);
      const from = port(around, true);
      return connect(p, recipes, newId(), from, port(inner));
    },
    (p) => {
      const first = any(p.nodes);
      const same = p.nodes.filter((n) => n.parent === first?.parent);
      const some = new Set(same.slice(0, 3).map((n) => n.id));
      return groupNodes(p, some, newId(), newId);
    },
    (p) => toggleBuilt(p, "node", any(p.nodes)?.id ?? ""),
  ];
  for (let round = 0; round < 40; round++) {
    const { a, b, sync, undo } = pair();
    for (let i = 0; i < 12; i++) {
      for (let n = random(5); n >= 0; n--) a(any(steps)!);
      for (let n = random(5); n >= 0; n--) b(any(steps)!);
      if (!random(3)) undo(random(2) ? "a" : "b");
      sync();
    }
  }
});
