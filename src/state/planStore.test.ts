import { beforeEach, expect, test } from "vitest";

import { addNode, emptyPlan, setLimit, specialKind } from "../plan/operations";
import type { Plan } from "../plan/types";
import { moveNodes } from "../plan/layout";
import { MOVE, usePlanStore } from "./planStore";

const moveNode = (p: Plan, id: string, x: number, y: number) =>
  moveNodes(p, [{ id, position: { x, y } }]);

const store = () => usePlanStore.getState();
const add = (id: string) =>
  store().update((p) => addNode(p, id, specialKind("sink"), 0, 0));
const ids = () => store().plan.nodes.map((n) => n.id);

beforeEach(() => store().reset(emptyPlan));

test("undoes and redoes, and a new change drops what could be redone", () => {
  add("a");
  add("b");
  store().undo();
  expect(ids()).toEqual(["a"]);
  store().undo();
  store().undo();
  expect(ids()).toEqual([]);
  store().redo();
  expect(ids()).toEqual(["a"]);
  add("c");
  store().redo();
  expect(ids()).toEqual(["a", "c"]);
});

test("makes one step of a group until it ends", () => {
  add("a");
  add("b");
  for (const x of [1, 2, 3]) {
    store().update((p) => moveNode(moveNode(p, "a", x, 0), "b", x, 0), MOVE);
  }
  store().endGroup();
  store().update((p) => moveNode(p, "a", 9, 0), MOVE);
  store().undo();
  expect(store().plan.nodes.map((n) => n.x)).toEqual([3, 3]);
  store().undo();
  expect(store().plan.nodes.map((n) => n.x)).toEqual([0, 0]);
});

test("makes no step for a change that changes nothing", () => {
  add("a");
  const before = store().past.length;
  store().update((p) => moveNode(p, "a", 0, 0));
  store().update((p) => setLimit(p, "a", ""));
  expect(store().past).toHaveLength(before);
});

test("keeps at most 100 steps", () => {
  for (let i = 0; i < 105; i++) add(`n${i}`);
  expect(store().past).toHaveLength(100);
  for (let i = 0; i < 105; i++) store().undo();
  expect(ids()).toHaveLength(5);
});
