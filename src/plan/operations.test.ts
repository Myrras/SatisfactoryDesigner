import { expect, test } from "vitest";

import type { Recipe } from "../ipc/types";
import {
  addNode,
  connect,
  connectionPart,
  disconnect,
  emptyPlan,
  isValidLimit,
  matchingPort,
  partAt,
  removeNodes,
  setLimit,
  settlePorts,
  specialKind,
} from "./operations";
import { moveNodes } from "./layout";
import type { NodeKind, Plan } from "./types";

const moveNode = (p: Plan, id: string, x: number, y: number) =>
  moveNodes(p, [{ id, position: { x, y } }]);

const recipe = (name: string, inputs: string[], outputs: string[]): Recipe => ({
  name,
  machine: "Press",
  machineIcon: "Press",
  alternate: false,
  inputs: inputs.map((part) => ({ part, perMinute: "1" })),
  outputs: outputs.map((part) => ({ part, perMinute: "1" })),
});
const recipes = new Map(
  [
    recipe("Ore", [], ["Ore"]),
    recipe("Plate", ["Ore"], ["Plate"]),
    recipe("Frame", ["Rod", "Plate"], ["Frame"]),
    recipe("Recycle", ["Plate"], ["Plate"]),
  ].map((r) => [r.name, r]),
);

const port = (node: string, p = 0) => ({ node, port: p });
const plan = (...nodes: [string, NodeKind][]) =>
  nodes.reduce<Plan>((p, [id, kind]) => addNode(p, id, kind, 0, 0), emptyPlan);
const made = (name: string): [string, NodeKind] => [
  name,
  { type: "recipe", recipe: name },
];
const splurger = (id: string): [string, NodeKind] => [
  id,
  specialKind("splurger"),
];
const link = (p: Plan, id: string, from: string, to: string) =>
  connect(p, recipes, id, port(from), port(to));

test("adds, moves and limits nodes without touching the old plan", () => {
  const before = plan(made("Ore"));
  const after = setLimit(moveNode(before, "Ore", 3, 4), "Ore", "1 1/5");
  expect(after.nodes[0]).toEqual({
    id: "Ore",
    parent: null,
    x: 3,
    y: 4,
    limit: "1 1/5",
    kind: { type: "recipe", recipe: "Ore" },
  });
  expect(before.nodes[0]).toMatchObject({ x: 0, limit: "" });
});

test("connects only equal parts and existing ports", () => {
  const p = plan(made("Ore"), made("Plate"), made("Frame"), made("Recycle"));
  expect(link(p, "c", "Ore", "Plate").connections).toEqual([
    { id: "c", from: port("Ore"), to: port("Plate"), part: "Ore" },
  ]);
  expect(link(p, "c", "Ore", "Frame")).toBe(p);
  expect(connectionPart(p, recipes, port("Plate"), port("Frame", 1))).toBe(
    "Plate",
  );
  expect(connectionPart(p, recipes, port("Ore"), port("Plate", 1))).toBeNull();
  expect(link(p, "c", "Recycle", "Recycle").connections).toHaveLength(1);
});

test("connecting the same ports again removes the connection", () => {
  let p = plan(made("Ore"), made("Plate"));
  p = link(p, "a", "Ore", "Plate");
  expect(link(p, "b", "Ore", "Plate").connections).toEqual([]);
});

test("special nodes take a part, spread it and become free again", () => {
  let p = plan(made("Ore"), made("Recycle"), splurger("a"), splurger("b"));
  p = link(p, "ab", "a", "b");
  expect(p.connections[0].part).toBe("");
  p = link(p, "in", "Ore", "a");
  expect(p.connections.map((c) => c.part)).toEqual(["Ore", "Ore"]);
  expect(partAt(p, recipes, port("b"), "out")).toBe("Ore");
  expect(link(p, "x", "b", "Recycle")).toBe(p);

  p = disconnect(p, recipes, "in");
  expect(partAt(p, recipes, port("a"), "in")).toBe("Ore");
  p = disconnect(p, recipes, "ab");
  expect(partAt(p, recipes, port("a"), "in")).toBe("");
});

test("removes nodes together with their connections", () => {
  let p = plan(made("Ore"), made("Plate"), made("Recycle"));
  p = link(p, "a", "Ore", "Plate");
  p = link(p, "b", "Plate", "Recycle");
  p = removeNodes(p, recipes, new Set(["Ore"]));
  expect(p.nodes.map((n) => n.id)).toEqual(["Plate", "Recycle"]);
  expect(p.connections.map((c) => c.id)).toEqual(["b"]);
});

test("frees special nodes from the part of a connection that did not fit", () => {
  let p = plan(made("Ore"), made("Recycle"), splurger("a"), splurger("b"));
  p = link(p, "ab", "a", "b");
  p = link(p, "in", "Ore", "a");
  p = link(p, "in2", "Ore", "b");
  // An update of the game: it made Slag when this was saved.
  p = {
    ...p,
    connections: p.connections.map((c) => ({ ...c, part: "Slag" })),
  };
  // Another recipe still gives it that part.
  p = disconnect(p, recipes, "in");
  expect(p.connections.map((c) => c.part)).toEqual(["Slag", "Slag"]);
  expect(link(p, "in", "Ore", "a")).toBe(p);

  for (const freed of [
    disconnect(p, recipes, "in2"),
    removeNodes(p, recipes, new Set(["Ore"])),
  ]) {
    expect(freed.connections).toEqual([
      { id: "ab", from: port("a"), to: port("b"), part: "" },
    ]);
  }
  p = link(disconnect(p, recipes, "in2"), "in", "Ore", "a");
  expect(p.connections.map((c) => c.part)).toEqual(["Ore", "Ore"]);
});

test("moves connections to the ports of a recipe that was not known", () => {
  // An import numbers the parts by name: Plate, Rod.
  const line = (id: string, to: string, p: number, part: string) => ({
    id,
    from: port("a"),
    to: port(to, p),
    part,
  });
  const p: Plan = {
    ...plan(splurger("a"), made("Frame"), made("Plate")),
    connections: [
      line("plate", "Frame", 0, "Plate"),
      line("rod", "Frame", 1, "Rod"),
      line("gone", "Frame", 2, "Slag"),
      line("any", "Frame", 3, ""),
      line("known", "Plate", 1, "Ore"),
    ],
  };
  const was = new Map([...recipes].filter(([name]) => name !== "Frame"));
  const ports = (q: Plan) => q.connections.map((c) => c.to.port);
  const settled = settlePorts(p, was, recipes);
  expect(ports(settled)).toEqual([1, 0, 2, 3, 1]);
  expect(settlePorts(settled, was, recipes)).toBe(settled);
  // What a known recipe has changed is for the user to look at.
  expect(settlePorts(p, recipes, recipes)).toBe(p);
  expect(settlePorts(p, recipes, was)).toBe(p);

  // Two that would become the same: one stays, and so does what goes there.
  const twice = {
    ...p,
    connections: [
      line("a", "Frame", 0, "Plate"),
      line("b", "Frame", 2, "Plate"),
      line("c", "Frame", 3, "Rod"),
    ],
  };
  expect(ports(settlePorts(twice, was, recipes))).toEqual([1, 2, 0]);
  const stuck = {
    ...p,
    connections: [
      line("a", "Frame", 1, "Plate"),
      line("b", "Frame", 0, "Plate"),
      line("c", "Frame", 3, "Rod"),
    ],
  };
  expect(settlePorts(stuck, was, recipes)).toBe(stuck);
});

test("finds the port of a new node that takes a part", () => {
  const frame: NodeKind = { type: "recipe", recipe: "Frame" };
  expect(matchingPort(frame, recipes, "Plate", "in")).toBe(1);
  expect(matchingPort(frame, recipes, "Ore", "in")).toBe(-1);
  expect(matchingPort(frame, recipes, "", "out")).toBe(0);
  expect(matchingPort(specialKind("sink"), recipes, "Ore", "out")).toBe(-1);
});

test("validates limits", () => {
  const valid = ["", "6", "0", "1.2", ".5", "6/5", "1 1/5", " 4.32/3.6 "];
  const invalid = ["-1", "1/0", "1/0.0", "1 1/0", "1.5 1/2", "6/", "a", "1,5"];
  expect(valid.filter((t) => !isValidLimit(t))).toEqual([]);
  expect(invalid.filter(isValidLimit)).toEqual([]);
});
