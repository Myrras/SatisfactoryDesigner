import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { dragNodes } from "../plan/layout";
import {
  addNode,
  connect,
  emptyPlan,
  patchOutpost,
  setLimit,
  specialKind,
} from "../plan/operations";
import type { CalcResult, Plan } from "../plan/types";
import { keepCalculated, stopCalculation } from "./calculation";
import { usePlanStore } from "./planStore";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../lib/log", () => ({ logErr: vi.fn() }));

const store = () => usePlanStore.getState();
const answer = (value: string): CalcResult => ({
  values: { a: value },
  flows: {},
  ports: {},
  stored: {},
  clocks: {},
  issues: [],
});
const plan: Plan = ["a", "b", "o"].reduce(
  (p, id) =>
    addNode(p, id, specialKind(id === "o" ? "outpost" : "splurger"), 0, 0),
  emptyPlan,
);

interface Call {
  args: { plan: Plan; mode: string };
  resolve: (result: CalcResult) => void;
  reject: (error: unknown) => void;
}
let calls: Call[];
let stops: number;
let end: () => void = () => {};
const settled = () => new Promise((r) => setTimeout(r));

beforeEach(() => {
  calls = [];
  stops = 0;
  invoke.mockImplementation((command: string, args: Call["args"]) => {
    if (command === "plan_calculate_stop") stops++;
    if (command !== "plan_calculate") return Promise.resolve();
    return new Promise((resolve, reject) =>
      calls.push({ args, resolve, reject }),
    );
  });
  usePlanStore.setState(usePlanStore.getInitialState());
  store().reset(plan);
});
afterEach(() => end());

const limit = (text: string) => store().update((p) => setLimit(p, "a", text));

test("shows the answer to the latest request only", async () => {
  end = keepCalculated("full");
  limit("1");
  limit("2");
  expect(calls.map((c) => c.args.plan.nodes[0].limit)).toEqual(["", "1", "2"]);
  calls[1].resolve(answer("late"));
  calls[0].reject({ kind: "cancelled", message: "" });
  await settled();
  expect(store().result).toBeNull();
  calls[2].resolve(answer("2"));
  await settled();
  expect(store().result).toEqual(answer("2"));

  limit("3");
  // Still there while the next one runs.
  expect(store().result).toEqual(answer("2"));
  // The backend got the calls in another order.
  calls[3].reject({ kind: "cancelled", message: "" });
  await settled();
  expect(calls[4].args).toEqual(calls[3].args);
  calls[4].resolve(answer("3"));
  await settled();
  expect(store().result).toEqual(answer("3"));
});

test("calculates again for what matters, undo and another file", () => {
  end = keepCalculated("manual");
  const changes: [string, () => void][] = [
    ["limit", () => limit("1")],
    ["undo", () => store().undo()],
    ["redo", () => store().redo()],
    [
      "connection",
      () =>
        store().update((p) =>
          connect(
            p,
            new Map(),
            "ab",
            { node: "a", port: 0 },
            { node: "b", port: 0 },
          ),
        ),
    ],
    [
      "blueprint",
      () => store().update((p) => patchOutpost(p, "o", { blueprint: true })),
    ],
    [
      "clock",
      () =>
        store().update((p) => ({
          ...p,
          nodes: p.nodes.map((n) => ({ ...n, clock: "50" })),
        })),
    ],
    [
      "part",
      () =>
        store().update((p) => ({
          ...p,
          connections: p.connections.map((c) => ({ ...c, part: "Wire" })),
        })),
    ],
    ["other file", () => store().reset(emptyPlan)],
  ];
  for (const [what, change] of changes) {
    const before = calls.length;
    change();
    expect(calls.length, what).toBe(before + 1);
  }
  expect(calls[0].args.mode).toBe("manual");
});

test("does not calculate again for layout and names", () => {
  end = keepCalculated("full");
  store().update((p) =>
    connect(p, new Map(), "ab", { node: "a", port: 0 }, { node: "b", port: 0 }),
  );
  const before = calls.length;
  const grid = { on: false, x: 1, y: 1 };
  const moved = [{ id: "a", position: { x: 5, y: 6 } }];
  store().update((p) => dragNodes(p, moved, grid, "a"));
  store().update((p) => patchOutpost(p, "o", { title: "Iron" }));
  store().update((p) => ({
    ...p,
    nodes: p.nodes.map((n) => ({ ...n, inputOrder: [0], built: true })),
    connections: p.connections.map((c) => ({
      ...c,
      built: true,
      waypoints: [{ x: 1, y: 2 }],
    })),
  }));
  expect(store().past).toHaveLength(4);
  expect(calls).toHaveLength(before);
});

test("stops, until the next change", async () => {
  end = keepCalculated("full");
  stopCalculation();
  expect([store().result, stops]).toEqual(["unknown", 1]);
  calls[0].resolve(answer("late"));
  await settled();
  expect(store().result).toBe("unknown");
  // Nothing is running any more.
  stopCalculation();
  expect(stops).toBe(1);

  limit("1");
  expect(store().failure).toBeNull();
  calls[1].reject({ kind: "internal", message: "broken" });
  await settled();
  expect([store().result, store().failure]).toEqual(["unknown", "broken"]);
  limit("2");
  calls[2].resolve(answer("2"));
  await settled();
  expect([store().result, store().failure]).toEqual([answer("2"), null]);
});

test("shows and asks nothing in mode None", () => {
  end = keepCalculated("full");
  usePlanStore.setState({ result: answer("1") });
  end();
  expect(stops).toBe(1);
  end = keepCalculated("none");
  limit("1");
  expect(store().result).toBeNull();
  expect(calls).toHaveLength(1);
});
