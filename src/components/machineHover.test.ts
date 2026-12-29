import { expect, test } from "vitest";

import type { Summary } from "../ipc/types";
import { ENGLISH } from "../lib/i18n";
import type { ToBuild } from "../plan/build";
import { useSummaryStore } from "../state/summaryStore";
import { machineHover } from "./machineHover";

const t = (key: string) => ENGLISH[key as keyof typeof ENGLISH] ?? key;
const hover = (build: Partial<ToBuild>, shards?: number) =>
  machineHover(
    "a",
    "A",
    t,
    { count: "3", takes: [], gives: [], most: false, ...build },
    shards,
  ).split("\n");

test("tells in build mode exactly what each machine does", () => {
  const machines = { count: "7/3", clock: "100", power: null, cost: [] };
  const points = { inputPoints: "0", outputPoints: "0" };
  useSummaryStore.setState({
    summary: { nodes: { a: { ...machines, ...points } } } as unknown as Summary,
  });
  expect(hover({ power: "1750/9" })).toContain(
    "Each puts out: 194.44 (= 1750/9) MW",
  );
  expect(hover({}, 2)).toContain("Somersloop: each 2");
  expect(hover({}).join()).not.toContain("Somersloop");
  const takes = [{ part: "Ore", fluid: false, amount: "60" }];
  expect(hover({ takes, most: true })).toContain(
    "Each takes in: max 60 /min Ore",
  );
});

test("tells in build mode how many copies of a blueprint are needed", () => {
  // It is no machine, so the summary does not have it.
  useSummaryStore.setState({ summary: null });
  expect(hover({ copies: "7/3" })).toEqual(["A", "3×: 2.33 (= 7/3) needed"]);
});
