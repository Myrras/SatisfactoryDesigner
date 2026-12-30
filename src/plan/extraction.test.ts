import { expect, test } from "vitest";

import { extraction } from "./extraction";
import type { Context } from "./machines";

const machine = (
  name: string,
  variants: [string, string][],
  capacities: [string, string][] = [],
) => ({
  name,
  multi: capacities.length > 0,
  showPpm: false,
  autoRound: false,
  defaultMax: null,
  variants: variants.map(([name, ratio], i) => ({
    name,
    default: !i,
    ratio,
    overclock: true,
    shards: 0,
    boost: "1/2",
  })),
  capacities: capacities.map(([name, ratio]) => ({
    name,
    default: name === "Normal",
    ratio,
    color: null,
  })),
});
const nodes: [string, string][] = [
  ["Impure", "1/2"],
  ["Normal", "1"],
  ["Pure", "2"],
];
const digs = (part: string, machine: string, perMinute: string) => ({
  name: `${part} from ${machine}`,
  machine,
  machineIcon: machine,
  alternate: false,
  inputs: [],
  outputs: [{ part, perMinute }],
});
const context: Context = {
  machines: new Map(
    [
      machine(
        "Miner",
        [
          ["Miner Mk.1", "60"],
          ["Miner Mk.2", "120"],
          ["Miner Mk.3", "240"],
        ],
        nodes,
      ),
      machine("Oil Extractor", [["Oil Extractor", "1"]], nodes),
      machine("Water Extractor", [["Water Extractor", "1"]]),
      machine("Resource Well Extractor", [["", "1"]], nodes),
    ].map((m) => [m.name, m]),
  ),
  recipes: new Map(
    [
      digs("Sulfur", "Miner", "1"),
      digs("Crude Oil", "Oil Extractor", "120"),
      digs("Water", "Water Extractor", "120"),
      digs("Crude Oil", "Resource Well Extractor", "60"),
    ].map((r) => [r.name, r]),
  ),
};
const fluids = new Set(["Crude Oil", "Water"]);

test("counts the extractors and the belt or pipe for it", () => {
  const mk3 = { Miner: { machine: "Miner Mk.3" } };
  const pure = { Miner: { machine: "Miner Mk.3", capacity: "Pure" } };
  for (const [part, perMinute, chosen, machine, count, last, line] of [
    // 240 a minute each.
    ["Sulfur", "480", mk3, "Miner Mk.3", "2", undefined, "1 Mk.4"],
    // 1280 / 240 = 5 1/3, over what one belt can carry.
    ["Sulfur", "1280", mk3, "Miner Mk.3", "6", "100/3", "2 Mk.5"],
    ["Sulfur", "480", pure, "Miner Mk.3", "1", undefined, "1 Mk.4"],
    ["Sulfur", "480", {}, "Miner Mk.1", "8", undefined, "1 Mk.4"],
    ["Crude Oil", "480", {}, "Oil Extractor", "4", undefined, "1 Mk.2"],
    ["Water", "400/9", {}, "Water Extractor", "1", "1000/27", "1 Mk.1"],
    // A machine does not go below 1%.
    ["Water", "121", {}, "Water Extractor", "2", "1", "1 Mk.1"],
  ] as const) {
    const found = extraction(part, perMinute, context, fluids, {
      machines: {},
      extraction: chosen,
    });
    expect(found).toMatchObject({ machine, count });
    expect(found?.last).toBe(last);
    expect(`${found?.line?.count} Mk.${found?.line?.mark}`).toBe(line);
  }
  const none = { machines: {}, extraction: {} };
  expect(extraction("Sulfur", "0", context, fluids, none)).toBeNull();
  expect(extraction("Leaves", "5", context, fluids, none)).toBeNull();
});

test("starts from the defaults for machines that are placed", () => {
  const machines = { Miner: { machine: "Miner Mk.2", capacity: "Impure" } };
  const find = (extraction_: Record<string, { capacity: string }>) =>
    extraction("Sulfur", "120", context, fluids, {
      machines,
      extraction: extraction_,
    });
  expect(find({})).toMatchObject({ capacity: "Impure", count: "2" });
  expect(find({ Miner: { capacity: "Pure" } })).toMatchObject({
    machine: "Miner Mk.2",
    count: "1",
    last: "50",
  });
});
