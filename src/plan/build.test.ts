import { expect, test } from "vitest";

import gameData from "../../game/game_data.json?raw";

import {
  BELTS,
  groupTotals,
  lineFor,
  machineCounter,
  progress,
  toBuild,
  toggleBuilt,
} from "./build";
import { copyText, pasteText } from "./clipboard";
import type { Context } from "./machines";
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

const context: Context = {
  recipes: new Map([
    [
      "Ore",
      {
        name: "Ore",
        machine: "Press",
        machineIcon: "Press",
        alternate: false,
        inputs: [{ part: "Rock", perMinute: "30" }],
        outputs: [{ part: "Ore", perMinute: "20" }],
      },
    ],
  ]),
  machines: new Map(
    [
      { name: "Press", overclock: true, capacities: [] },
      {
        name: "AWESOME Sink",
        overclock: false,
        capacities: [
          { name: "Mk.1 Belt", default: true, ratio: "60", color: null },
        ],
      },
    ].map(({ name, overclock, capacities }) => [
      name,
      {
        name,
        multi: false,
        showPpm: false,
        autoRound: false,
        defaultMax: null,
        variants: [
          { name, default: true, ratio: "1", overclock, shards: 0, boost: "1" },
        ],
        capacities,
      },
    ]),
  ),
};
const summed = (count: string, clock = "100", power: string | null = null) => ({
  count,
  clock,
  power: power === null ? null : { made: true, average: power, peak: power },
  inputPoints: "0",
  outputPoints: "0",
  cost: [],
});
const build = (
  kind: NodeKind,
  value: string | null,
  machines?: ReturnType<typeof summed>,
  rates: [string | null, string | null] = [null, null],
) =>
  toBuild(node("a", kind), context, new Set(["Rock"]), value, machines, {
    in: [{ part: "Rock", amount: rates[0] }],
    out: [{ part: "Ore", amount: rates[1] }],
  });

test("rounds machines up, all at one lower clock speed", () => {
  // 2.25 of them: 3 at 75%, as whole machines, the optimiser and the costs do.
  const three = build(ore, "9/4", summed("9/4"), ["135/2", "45"]);
  expect(three).toMatchObject({
    count: "3",
    clock: "75",
    takes: [{ part: "Rock", fluid: true, amount: "45/2" }],
    gives: [{ part: "Ore", fluid: false, amount: "15" }],
    most: false,
  });
  // From the clock speed that is set, and exact where decimals are not.
  expect(build(ore, "7/3", summed("7/3", "150"))).toMatchObject({
    count: "3",
    clock: "350/3",
  });
  // Rounded already.
  expect(build(ore, "3", summed("3", "75"))).toMatchObject({
    count: "3",
    clock: "75",
  });
  expect(build(ore, "0", summed("0"))).toEqual({
    count: "0",
    takes: [],
    gives: [],
    most: false,
  });
  expect(build(ore, null)).toMatchObject({ count: null });
  // A generator, by the power it makes.
  const power = build(ore, "3/2", summed("3/2", "100", "225"));
  expect(power).toMatchObject({ count: "2", clock: "75", power: "225/2" });
});

test("knows whether the limit counts machines or parts per minute", () => {
  const rated = (ppm: boolean, fluids: string[]) => {
    const machine = { ...node("a", ore), ppm };
    const ports = { in: [], out: [] };
    const parts = new Set(fluids);
    return toBuild(machine, context, parts, "20", summed("1"), ports).rated;
  };
  expect(rated(false, ["Ore"])).toBeUndefined();
  // Of what it makes, not of what it takes in.
  expect(rated(true, ["Rock"])).toEqual({ fluid: false });
  expect(rated(true, ["Ore"])).toEqual({ fluid: true });
});

test("says what a machine does at most if it cannot run any slower", () => {
  const sink = build({ type: "sink" }, "90", summed("3/2"), ["90", null]);
  expect(sink).toEqual({
    count: "2",
    capacity: "Mk.1 Belt",
    clock: undefined,
    takes: [{ part: "Rock", fluid: true, amount: "60" }],
    gives: [],
    power: undefined,
    most: true,
  });
  // The game stops at 1%.
  const slow = build(ore, "1/500", summed("1/500"), ["3/50", "1/25"]);
  expect(slow).toMatchObject({
    count: "1",
    clock: "1",
    gives: [{ part: "Ore", fluid: false, amount: "1/5" }],
    most: true,
  });
});

test("counts what is no machine by what it is", () => {
  const through = { part: "Rock", fluid: true, amount: "60" };
  // How many splitters that takes is not known.
  expect(build({ type: "splurger" }, "60")).toMatchObject({ through });
  expect(build({ type: "splurger" }, "60").count).toBeUndefined();
  const store: NodeKind = { type: "storage", mode: "full" };
  expect(build(store, "60")).toMatchObject({ count: "1", through });
  expect(build(store, "0").through).toBeUndefined();
  expect(build(outpost(true), "5/2")).toMatchObject({
    count: "3",
    copies: "5/2",
  });
  expect(build(outpost(true), "2").copies).toBeUndefined();
});

test("finds the lowest mark for a line, and how many beside each other", () => {
  const text = (amount: string | null, pipe = false) => {
    const line = lineFor(amount, pipe);
    return line && `${line.count}x${line.mark}`;
  };
  const belts = {
    "0": "1x1",
    "60": "1x1",
    "6001/100": "1x2",
    "270": "1x3",
    "811/3": "1x4",
    "780": "1x5",
    "1200": "1x6",
    // Two that each carry 600.5: a Mk.5 does.
    "1201": "2x5",
    "2400": "2x6",
    "7200": "6x6",
  };
  for (const [amount, line] of Object.entries(belts)) {
    expect(text(amount), amount).toBe(line);
  }
  expect(
    ["300", "301", "600", "601", "1801"].map((a) => text(a, true)),
  ).toEqual(["1x1", "1x2", "1x2", "2x2", "4x2"]);
  expect(text(null)).toBeNull();
  expect(text("-5")).toBeNull();
});

test("knows the belts as the game data have them for a sink", () => {
  const data = JSON.parse(gameData) as {
    multiMachines: {
      name: string;
      capacities?: { name: string; partsRatio: string }[];
    }[];
  };
  const sink = data.multiMachines.find((m) => m.name === "AWESOME Sink")!;
  expect(sink.capacities!.map((c) => [c.name, Number(c.partsRatio)])).toEqual(
    BELTS.map((most, i) => [`Mk.${i + 1} Belt`, most]),
  );
});

/** `"a > b"`: a line for each, with what goes over it. */
const network = (nodes: PlanNode[], flows: Record<string, string | null>) => {
  const connections = Object.keys(flows).map((id) => {
    const [from, to] = id.split(" ")[0].split(">");
    const end = (text: string) => ({
      node: text.replace("'", ""),
      port: 0,
      ...(text.endsWith("'") && { inside: true as const }),
    });
    return { id, from: end(from), to: end(to), part: "Ore" };
  });
  return groupTotals({ version: 1, nodes, connections }, flows).map(
    ({ level, amount, lines }) => [level, amount, lines.length],
  );
};
const makers = ["a", "b", "c", "x", "y"].map((id) => node(id, ore));

test("adds up what all lines of a group carry", () => {
  // Three factories of 30, and two that each take 45.
  const splurger = node("s", { type: "splurger" });
  const halves = { "s>x": "45", "s>y": "45" };
  expect(
    network([...makers, splurger], {
      ...{ "a>s": "30", "b>s": "30", "c>s": "30" },
      ...halves,
    }),
  ).toEqual([[null, "90", 5]]);
  // The same without a splitter, by the ports that the lines share.
  const straight = { "a>x": "30", "b>x": "15", "b>y": "15", "c>y": "30" };
  expect(network(makers, straight)).toEqual([[null, "90", 4]]);
  expect(network(makers, { "a>x": "45", "a>y": "45" })).toHaveLength(1);
  expect(network(makers, { "a>x": "1/3", "b>x": "1/3" })).toEqual([
    [null, "2/3", 2],
  ]);
});

test("keeps the totals of groups apart, and leaves out what adds nothing", () => {
  // Not one of the whole factory.
  const two = { "a>x": "30", "b>x": "30", "c>y": "10", "c>y 2": "20" };
  expect(network(makers, two)).toEqual([
    [null, "60", 2],
    [null, "30", 2],
  ]);
  expect(network(makers, { "a>x": "30" })).toEqual([]);
  // One line has all of it already, or the rest is not known.
  const splurger = node("s", { type: "splurger" });
  const one = { "a>s": "90", "s>x": "45", "s>y": "45" };
  expect(network([...makers, splurger], one)).toEqual([]);
  expect(network(makers, { "a>x": "30", "b>x": null })).toEqual([]);
  expect(network(makers, { "a>x": "30", "b>x": "-5" })).toEqual([]);
});

test("takes the most a group carries if a splitter gives or takes some", () => {
  const nodes = [...makers, node("s", { type: "priorityMerger" })];
  const more = { "a>s": "30", "b>s": "30", "s>x": "20", "s>y": "20" };
  expect(network(nodes, more)).toEqual([[null, "60", 4]]);
  const less = { "a>s": "10", "b>s": "10", "s>x": "40", "s>y": "40" };
  expect(network(nodes, less)).toEqual([[null, "80", 4]]);
});

test("counts what comes back to a splitter in a balancer", () => {
  const splurgers = ["m", "s", "r"].map((id) => node(id, { type: "splurger" }));
  // Two makers of 55, five that take 22, and a sixth of all goes around.
  const flows = {
    ...{ "a>m": "55", "b>m": "55", "r>m": "22", "m>s": "66", "m>r": "66" },
    ...{ "s>c": "22", "s>x": "22", "s>y": "22", "r>p": "22", "r>q": "22" },
  };
  const nodes = [...makers, ...splurgers, node("p", ore), node("q", ore)];
  expect(network(nodes, flows)).toEqual([[null, "132", 10]]);
  // A line that has all of the loop as well needs no total.
  const one = { "a>m": "90", "r>m": "10", "m>r": "100", "r>x": "90" };
  expect(network(nodes, one)).toEqual([]);
});

test("ends a group at the border of an outpost", () => {
  const nodes = [
    ...makers,
    node("o", outpost(true)),
    ...["p", "q"].map((id) => node(id, ore, "o")),
  ];
  // Two copies, of which each gets 45 inside.
  const flows = { "a>o": "60", "b>o": "30", "o'>p": "30", "o'>q": "15" };
  expect(network(nodes, flows)).toEqual([
    [null, "90", 2],
    ["o", "45", 2],
  ]);
});
