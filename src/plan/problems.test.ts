import { expect, test } from "vitest";

import { count, findProblems, problemsInside } from "./problems";
import type { CalcResult, Issue, NodeKind, Plan, PlanNode } from "./types";

const recipe: NodeKind = { type: "recipe", recipe: "Ore" };
const outpost: NodeKind = {
  type: "outpost",
  title: "",
  blueprint: false,
  inputs: 0,
  outputs: 0,
};
const node = (id: string, parent: string | null, more = {}): PlanNode => ({
  id,
  parent,
  x: 0,
  y: 0,
  limit: "",
  kind: recipe,
  ...more,
});
const plan: Plan = {
  version: 1,
  nodes: [
    node("a", null),
    node("out", null, { kind: outpost }),
    node("in", "out", { kind: outpost }),
    node("b", "in", { limit: "1,5" }),
    node("c", "in"),
  ],
  connections: [],
};
const issue = (kind: Issue["kind"], ...nodes: string[]): Issue => ({
  kind,
  nodes,
  connections: [],
});
const result = (...issues: Issue[]): CalcResult => ({
  values: {},
  flows: {},
  ports: {},
  stored: {},
  clocks: {},
  issues,
});
const all = { negative: true, conflict: true };
const kinds = (...args: Parameters<typeof findProblems>) =>
  findProblems(...args).map((p) => p.kind);

test("lists the worst first, without what is gone or not marked", () => {
  const found = result(
    issue("held", "a"),
    issue("conflict", "a"),
    issue("negative", "gone", "c"),
    issue("unlimited", "gone"),
  );
  expect(kinds(plan, found, all)).toEqual([
    "invalidLimit",
    "negative",
    "conflict",
    "held",
  ]);
  expect(findProblems(plan, found, all)[1].nodes).toEqual(["c"]);
  const quiet = { negative: false, conflict: false };
  expect(kinds(plan, found, quiet)).toEqual(["invalidLimit", "held"]);
  // An invalid limit is one without any numbers too.
  expect(kinds(plan, null, all)).toEqual(["invalidLimit"]);
  expect(kinds(plan, "unknown", all)).toEqual(["invalidLimit"]);
});

test("counts what there is to solve", () => {
  const { nodes } = plan;
  const good = { ...plan, nodes: nodes.map((n) => ({ ...n, limit: "" })) };
  const of = (...issues: Issue[]) =>
    count(findProblems(good, result(...issues), all));
  expect(of()).toEqual({ all: 0, level: "info" });
  expect(of(issue("held", "a"))).toEqual({ all: 0, level: "info" });
  expect(of(issue("held", "a"), issue("unlimited", "a", "c"))).toEqual({
    all: 1,
    level: "warning",
  });
  expect(of(issue("unlimited", "a"), issue("unsolved", "c"))).toEqual({
    all: 2,
    level: "error",
  });
});

test("counts a problem once in each outpost around it", () => {
  const found = findProblems(
    plan,
    result(issue("unlimited", "a", "b", "c"), issue("held", "c")),
    all,
  );
  const inside = problemsInside(plan.nodes, found);
  expect([...inside].map(([id, some]) => [id, some.length])).toEqual([
    ["in", 2],
    ["out", 2],
  ]);
});
