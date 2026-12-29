import { expect, test } from "vitest";

import type { MachineInfo, Recipe } from "../ipc/types";
import * as q from "../lib/fraction";
import {
  applyDefault,
  changeNodes,
  newRates,
  OTHER,
  parseClock,
  set,
  setMultiplier,
  stepClock,
  withDefaults,
  type Change,
  type Context,
} from "./machines";
import { addNode, emptyPlan, specialKind } from "./operations";
import type { NodeKind, Plan, PlanNode } from "./types";

const variant = (name: string, ratio = "1", shards = 0) => ({
  name,
  default: true,
  ratio,
  overclock: true,
  shards,
  boost: "1/2",
});
const single = (name: string, shards = 0): MachineInfo => ({
  name,
  multi: false,
  showPpm: false,
  autoRound: false,
  defaultMax: null,
  variants: [variant(name, "1", shards)],
  capacities: [],
});
const miner: MachineInfo = {
  ...single("Miner"),
  multi: true,
  showPpm: true,
  defaultMax: "60",
  variants: [
    variant("Miner Mk.1", "60"),
    { ...variant("Miner Mk.3", "240"), default: false },
  ],
  capacities: [
    { name: "Impure", default: false, ratio: "1/2", color: 1 },
    { name: "Normal", default: true, ratio: "1", color: null },
  ],
};
const recipe = (
  name: string,
  machine: string,
  inputs: string,
  outputs: string,
): Recipe => {
  const rates = (text: string) =>
    text ? [{ part: name, perMinute: text }] : [];
  return {
    name,
    machine,
    machineIcon: machine,
    alternate: false,
    inputs: rates(inputs),
    outputs: rates(outputs),
  };
};
const context: Context = {
  recipes: new Map(
    [
      recipe("Ore", "Miner", "", "1"),
      recipe("Rod", "Constructor", "15", "15"),
      recipe("Screw", "Assembler", "10", "50/3"),
      {
        ...recipe("Elevator", "Lift", "10", ""),
        spaceElevatorMultiplier: true,
      },
    ].map((r) => [r.name, r]),
  ),
  machines: new Map(
    [
      miner,
      single("Constructor", 1),
      single("Assembler", 2),
      single("Lift"),
      single("Storage Container"),
      single("Fluid Buffer"),
    ].map((m) => [m.name, m]),
  ),
};
const node = (kind: NodeKind | string, rest: Partial<PlanNode> = {}) =>
  ({
    id: typeof kind === "string" ? kind : kind.type,
    parent: null,
    x: 0,
    y: 0,
    limit: "",
    kind: typeof kind === "string" ? { type: "recipe", recipe: kind } : kind,
    ...rest,
  }) as PlanNode;
const change = (n: PlanNode, ...changes: Change[]) =>
  changes.reduce<PlanNode>((next, c) => set(next, context, c), n);

test("converts a limit between machines and parts per minute without loss", () => {
  for (const [kind, limit, ppm] of [
    ["Rod", "5 1/3", "80"],
    ["Rod", "1.2", "18"],
    ["Screw", "1/7", "50/21"],
    ["Rod", "", ""],
  ]) {
    const there = change(node(kind, { limit }), { ppm: true });
    expect([there.ppm, there.limit]).toEqual([true, ppm]);
    const back = change(there, { ppm: false });
    expect(back).not.toHaveProperty("ppm");
    expect(q.parse(back.limit)).toEqual(q.parse(limit));
  }
  // With the variant, capacity, clock speed and somersloops of the node.
  const fast = node("Screw", { limit: "3", clock: "50", shards: 1 });
  expect(change(fast, { ppm: true }).limit).toBe("75/2");
  const ore = node("Ore", {
    limit: "120",
    machine: "Miner Mk.3",
    capacity: "Impure",
  });
  expect(change(ore, { ppm: false })).toMatchObject({
    ppm: false,
    limit: "1",
  });
  // Without outputs the rate is that of the input, times the multiplier.
  const lift = node("Elevator", { limit: "2" });
  // That of other recipes is not for the elevator.
  const doubled = {
    ...context,
    multipliers: { spaceElevator: "2", input: "3" },
  };
  expect(set(lift, doubled, { ppm: true }).limit).toBe("40");
});

test("minus and plus go to the next whole number of machines", () => {
  const step = (n: PlanNode, shown: string, up: boolean, rounded?: string) =>
    stepClock(n, context, shown, rounded, up);
  const rod = node("Rod");
  expect(step(rod, "16/3", false).clock).toBe("800/9");
  expect(step(rod, "16/3", true).clock).toBe("320/3");
  expect(step(rod, "5", false).clock).toBe("250/3");
  expect(step(rod, "5", true).clock).toBe("125");
  // The parts per minute stay: 6 machines at 800/9% make as much as 16/3.
  const six = step(rod, "16/3", false);
  expect(step(six, "6", true).clock).toBe("320/3");
  // Never above 250%, and no lower than one machine.
  expect(step(rod, "3/2", true).clock).toBe("150");
  expect(step(node("Rod", { clock: "200" }), "3/2", true).clock).toBe("250");
  const top = node("Rod", { clock: "250" });
  expect(step(top, "4", true)).toBe(top);
  expect(step(rod, "1", true)).toBe(rod);
  expect(step(rod, "0", false)).toBe(rod);
  expect(step(rod, "?", false)).toBe(rod);
  // In parts per minute the value and the limit stay.
  const ppm = node("Rod", { ppm: true, limit: "80" });
  expect(step(ppm, "80", false)).toMatchObject({
    clock: "800/9",
    limit: "80",
  });
  // A limit that fixes the number moves along; another one stays.
  const limited = node("Rod", { limit: "5 1/3" });
  expect(step(limited, "16/3", false)).toMatchObject({
    clock: "800/9",
    limit: "6",
  });
  expect(step(node("Rod", { limit: "9" }), "16/3", false).limit).toBe("9");
  // From auto round: 6 machines at 800/9%, then 7.
  const auto = node("Rod", { autoRound: true, limit: "16/3" });
  const seven = step(auto, "6", false, "800/9");
  expect(seven).toMatchObject({ clock: "1600/21", limit: "7" });
  expect(seven).not.toHaveProperty("autoRound");
});

test("keeps the limit when the clock speed is typed, and turns auto round off", () => {
  const limited = node("Rod", { limit: "3", clock: "200" });
  const auto = change(limited, { autoRound: true });
  // The limit counts at 100% then: the same parts per minute.
  expect(auto).toMatchObject({ autoRound: true, limit: "6" });
  expect(auto).not.toHaveProperty("clock");
  for (const byHand of [{ clock: "50" }, { clock: "100" }, { limit: "7" }]) {
    expect(change(auto, byHand)).not.toHaveProperty("autoRound");
  }
  expect(change(limited, { clock: "100" })).not.toHaveProperty("clock");
  expect(change(limited, { clock: "50" }).limit).toBe("3");
  expect(["0", "251", "x", ""].filter((t) => parseClock(t))).toEqual([]);
  expect(["250", "1/3", "33 1/3"].filter((t) => parseClock(t))).toHaveLength(3);
});

test("changes all of a mixed selection that has the setting", () => {
  let plan: Plan = emptyPlan;
  const kinds: [string, NodeKind][] = [
    ["ore", { type: "recipe", recipe: "Ore" }],
    ["rod", { type: "recipe", recipe: "Rod" }],
    ["screw", { type: "recipe", recipe: "Screw" }],
    ["store", specialKind("storage")],
    ["box", specialKind("blueprint")],
    ["split", specialKind("splurger")],
  ];
  for (const [id, kind] of kinds) plan = addNode(plan, id, kind, 0, 0);
  const ids = new Set(kinds.map(([id]) => id));
  const all = (c: Change) =>
    changeNodes(plan, ids, (n) => set(n, context, c)).nodes;
  const changed = (c: Change) =>
    all(c)
      .filter((n, i) => n !== plan.nodes[i])
      .map((n) => n.id);

  expect(changed({ clock: "150" })).toEqual(["ore", "rod", "screw"]);
  expect(changed({ machine: "Miner Mk.3" })).toEqual(["ore"]);
  expect(changed({ machine: "Fluid Buffer" })).toEqual(["store"]);
  expect(changed({ capacity: "Impure" })).toEqual(["ore"]);
  expect(changed({ autoRound: true })).toEqual(["ore", "rod", "screw", "box"]);
  expect(changed({ mode: "full" })).toEqual(["store"]);
  expect(changed({ limit: "2" })).toEqual(["ore", "rod", "screw", "box"]);
  expect(changed({ title: "A" })).toEqual([...ids]);
  expect(all({ title: "A" })[4].kind).toMatchObject({ title: "A" });
  // Each takes as many somersloops as fit.
  expect(all({ shards: 2 }).map((n) => n.shards)).toEqual([
    undefined,
    1,
    2,
    undefined,
    undefined,
    undefined,
  ]);
  expect(
    changeNodes(plan, ids, (n) => set(n, context, { ppm: false })),
  ).not.toBe(plan);
  expect(changeNodes(plan, ids, (n) => set(n, context, { title: "" }))).toBe(
    plan,
  );
});

test("gives a new machine the defaults, written only where they differ", () => {
  const fresh = (kind: string | NodeKind, all = {}) => {
    const made = withDefaults(node(kind), context, all);
    const set: Record<string, unknown> = { ...made };
    for (const key of ["id", "parent", "x", "y", "kind"]) delete set[key];
    const k = made.kind;
    return [set, k] as const;
  };
  expect(fresh("Ore")[0]).toEqual({ limit: "60" });
  expect(fresh("Rod")[0]).toEqual({ limit: "" });
  expect(
    fresh("Ore", {
      Miner: {
        ppm: true,
        machine: "Miner Mk.1",
        capacity: "Normal",
        autoRound: false,
      },
    })[0],
  ).toEqual({ limit: "60" });
  // The game's limit of 60 a minute, in machines of the chosen variant.
  expect(
    fresh("Ore", { Miner: { ppm: false, machine: "Miner Mk.3" } })[0],
  ).toEqual({ limit: "1/4", ppm: false, machine: "Miner Mk.3" });
  // One's own limit is in one's own unit.
  expect(
    fresh("Ore", {
      Miner: { ppm: false, limit: "3", autoRound: true, capacity: "Impure" },
    })[0],
  ).toEqual({ limit: "3", ppm: false, autoRound: true, capacity: "Impure" });
  expect(fresh("Rod", { [OTHER]: { limit: "2", ppm: true } })[0]).toEqual({
    limit: "2",
    ppm: true,
  });
  const store = fresh(specialKind("storage"), {
    "Storage Container": { mode: "empty", machine: "Fluid Buffer" },
  });
  expect(store).toEqual([
    { limit: "", machine: "Fluid Buffer" },
    { type: "storage", mode: "empty" },
  ]);
  expect(fresh(specialKind("splurger"))[0]).toEqual({ limit: "" });
  // The chooser shows the rate of that machine.
  const rates = (all = {}) =>
    newRates(context.recipes.get("Ore")!, context, all).outputs[0].perMinute;
  expect(rates()).toBe("60");
  expect(rates({ Miner: { machine: "Miner Mk.3" } })).toBe("240");
});

test("applies one default to the placed machines of a scope", () => {
  const plan: Plan = {
    ...emptyPlan,
    nodes: [
      node("Ore", { ppm: false, limit: "2" }),
      node("Rod", { limit: "2" }),
      { ...node("Ore"), id: "inner", parent: "o" },
    ],
  };
  const view = { level: null, selected: new Set(["inner"]) };
  const apply = (
    key: string,
    c: Change,
    scope: "everything" | "outpost" | "selected" = "everything",
  ) => applyDefault(plan, context, key, c, true, scope, view).nodes;

  expect(
    apply("Miner", { machine: "Miner Mk.3" }).map((n) => n.machine),
  ).toEqual(["Miner Mk.3", undefined, "Miner Mk.3"]);
  // A limit of 120 a minute, on a node that counts machines.
  expect(
    apply("Miner", { limit: "120" }, "outpost").map((n) => n.limit),
  ).toEqual(["2", "2", ""]);
  expect(apply("Miner", { limit: "180" }).map((n) => n.limit)).toEqual([
    "3",
    "2",
    "180",
  ]);
  expect(apply("Miner", { ppm: true }, "selected")[0]).toBe(plan.nodes[0]);
  expect(
    applyDefault(
      plan,
      context,
      OTHER,
      { limit: "2" },
      false,
      "everything",
      view,
    ),
  ).toBe(plan);
});

test("leaves multipliers of 1 out of the plan", () => {
  const two = setMultiplier(emptyPlan, "input", "2");
  expect(two.multipliers).toEqual({ input: "2" });
  expect(setMultiplier(two, "input", "2")).toBe(two);
  for (const one of ["1", "1.0", ""]) {
    expect(setMultiplier(two, "input", one)).not.toHaveProperty("multipliers");
  }
  expect(setMultiplier(emptyPlan, "power", "1")).toBe(emptyPlan);
});
