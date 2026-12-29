import { expect, test } from "vitest";

import { machineCounter, progress, toggleBuilt } from "./build";
import { copyText, pasteText } from "./clipboard";
import { disconnect, groupNodes } from "./operations";
import type { NodeKind, Plan, PlanConnection, PlanNode } from "./types";

const outpost = (blueprint = false): NodeKind => ({
  type: "outpost",
  title: "",
  blueprint,
  inputs: 1,
  outputs: 0,
});
const ore: NodeKind = { type: "recipe", recipe: "Ore" };
const node = (
  id: string,
  kind: NodeKind,
  parent: string | null = null,
): PlanNode => ({ id, parent, x: 0, y: 0, limit: "", kind });
const line = (
  id: string,
  from: string,
  to: string,
  inside?: true,
): PlanConnection => ({
  id,
  from: { node: from, port: 0, ...(inside && { inside }) },
  to: { node: to, port: 0 },
  part: "Ore",
});
/** A miner that feeds a sink two outposts deep. */
const plan: Plan = {
  version: 1,
  nodes: [
    node("ore", ore),
    node("out", outpost()),
    node("in", outpost(true), "out"),
    node("sink", { type: "sink" }, "in"),
    node("empty", outpost()),
  ],
  connections: [
    line("a", "ore", "out"),
    line("b", "out", "in", true),
    line("c", "in", "sink", true),
  ],
};
const built = ({ nodes, connections }: Plan) =>
  [...nodes, ...connections].filter((x) => x.built).map((x) => x.id);

test("checks off a machine or a line, and undoes that", () => {
  const machine = toggleBuilt(plan, "node", "ore");
  expect(built(machine)).toEqual(["ore"]);
  expect(toggleBuilt(machine, "node", "ore")).toEqual(plan);
  const both = toggleBuilt(machine, "connection", "b");
  expect(built(both)).toEqual(["ore", "b"]);
  // The flag goes with the line.
  expect(built(disconnect(both, new Map(), "b"))).toEqual(["ore"]);
});

test("checks off an outpost by what is in it, however deep", () => {
  const all = toggleBuilt(plan, "node", "out");
  expect(built(all)).toEqual(["sink", "b", "c"]);
  expect(toggleBuilt(all, "node", "out")).toEqual(plan);
  // What is left is done first.
  const partly = toggleBuilt(plan, "node", "sink");
  expect(built(toggleBuilt(partly, "node", "out"))).toEqual(built(all));
  expect(toggleBuilt(plan, "node", "empty")).toBe(plan);
});

test("counts the progress of each canvas with what is below it", () => {
  const partly = toggleBuilt(plan, "node", "in");
  expect(Object.fromEntries(progress(partly))).toEqual({
    null: { machines: { built: 1, all: 2 }, lines: { built: 1, all: 3 } },
    out: { machines: { built: 1, all: 1 }, lines: { built: 1, all: 2 } },
    in: { machines: { built: 1, all: 1 }, lines: { built: 1, all: 1 } },
    empty: { machines: { built: 0, all: 0 }, lines: { built: 0, all: 0 } },
  });
});

test("a pasted copy still has to be built", () => {
  const all = toggleBuilt(toggleBuilt(plan, "node", "ore"), "node", "out");
  const copied = copyText(all, new Set(["ore", "out"]))!;
  let n = 0;
  const pasted = pasteText(all, copied, { x: 0, y: 0 }, () => `new${n++}`)!;
  expect(pasted.plan.nodes).toHaveLength(9);
  expect(built(pasted.plan)).toEqual(built(all));
});

test("a built line stays built when its machine goes into an outpost", () => {
  const two: Plan = {
    ...plan,
    nodes: [node("ore", ore), ...["s1", "s2"].map((id) => node(id, ore))],
    connections: [
      { ...line("a", "ore", "s1"), built: true },
      line("b", "ore", "s2"),
    ],
  };
  const group = (ids: string[]) => {
    let n = 0;
    const next = groupNodes(two, new Set(ids), "new", () => `n${n++}`);
    return next.connections.map((c) => [c.to.node, !!c.built]);
  };
  // `b` is not touched.
  expect(group(["s1"])).toEqual([
    ["s2", false],
    ["new", true],
    ["s1", true],
  ]);
  // One line to the outpost for both.
  expect(group(["s1", "s2"])).toEqual([
    ["new", false],
    ["s1", true],
    ["s2", false],
  ]);
});

test("counts whole machines, in all copies of the blueprints around them", () => {
  const summary = (count: string) => ({
    count,
    clock: "100",
    power: null,
    inputPoints: "0",
    outputPoints: "0",
    cost: [],
  });
  const result = (copies: string | null) => ({
    values: { in: copies },
    flows: {},
    ports: {},
    stored: {},
    clocks: {},
    issues: [],
  });
  const count = (copies: string | null, id: string) =>
    machineCounter(plan.nodes, result(copies), {
      ore: summary("7/3"),
      sink: summary("3/2"),
    })(plan.nodes.find((n) => n.id === id)!);
  expect(count("5/2", "ore")).toBe(3n);
  expect(count("5/2", "sink")).toBe(6n);
  expect(count(null, "sink")).toBeNull();
  // A container is one, whatever goes through it.
  const store = node("st", { type: "storage", mode: "full" }, "in");
  const counter = machineCounter([...plan.nodes, store], result("2"), {});
  expect(counter(store)).toBe(2n);
  expect(counter(plan.nodes[0])).toBeNull();
});
