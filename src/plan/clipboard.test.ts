import { expect, test } from "vitest";

import { copyText, pasteText } from "./clipboard";
import { addNode, emptyPlan, specialKind } from "./operations";
import type { NodeKind, Plan } from "./types";

const kinds: Record<string, NodeKind> = {
  ore: { type: "recipe", recipe: "Ore" },
  store: specialKind("storage"),
  sink: specialKind("sink"),
};
const link = (id: string, from: string, to: string) => ({
  id,
  from: { node: from, port: 0 },
  to: { node: to, port: 0 },
  part: "Ore",
});
const plan: Plan = {
  ...Object.entries(kinds).reduce(
    (p, [id, kind], i) => addNode(p, id, kind, i * 100, 50 - i * 10),
    emptyPlan,
  ),
  connections: [link("in", "ore", "store"), link("out", "store", "sink")],
};

const ids = () => {
  let n = 0;
  return () => `new${n++}`;
};
const paste = (text: string) => pasteText(plan, text, { x: 7, y: 8 }, ids());

test("pastes copies with new ids and only the connections between them", () => {
  const text = copyText(plan, new Set(["ore", "store", "gone"]))!;
  const pasted = paste(text)!;

  expect(pasted.ids).toEqual(["new0", "new1"]);
  expect(pasted.plan.nodes.slice(3)).toEqual([
    { ...plan.nodes[0], id: "new0", x: 7, y: 18 },
    { ...plan.nodes[1], id: "new1", x: 107, y: 8 },
  ]);
  expect(pasted.plan.connections).toEqual([
    ...plan.connections,
    link("new2", "new0", "new1"),
  ]);
  expect(plan.nodes).toHaveLength(3);
});

test("copies nothing without a selection", () => {
  expect(copyText(plan, new Set(["gone"]))).toBeNull();
});

test("ignores text that is not ours or is broken", () => {
  const text = copyText(plan, new Set(["ore", "store", "sink"]))!;
  const broken = [
    "",
    "hello",
    "null",
    "[]",
    JSON.stringify(plan),
    text.replace('"version":1', '"version":2'),
    text.replace('"type":"sink"', '"type":"toString"'),
    text.replace('"mode":"partiallyFull"', '"mode":"half"'),
    text.replace('"x":0', '"x":"0"'),
    text.replace('"port":0', '"port":-1'),
    text.replace('"port":0', '"port":1.5'),
    text.replace('"id":"sink"', '"id":"ore"'),
    text.replace('"node":"sink"', '"node":"gone"'),
  ];
  expect(broken.filter((t) => paste(t) !== null)).toEqual([]);
});

test("drops fields that the save would refuse", () => {
  const text = copyText(plan, new Set(["ore"]))!;
  const extra = text.replace('"limit":""', '"limit":"","extra":1');
  expect(paste(extra)!.plan.nodes[3]).not.toHaveProperty("extra");
});

test("keeps what is set on a machine, and refuses what the save would", () => {
  const set = {
    ppm: false,
    machine: "Miner Mk.3",
    capacity: "Pure",
    clock: "250",
    shards: 1,
    title: "North",
    autoRound: false,
  };
  const nodes = plan.nodes.map((n) => (n.id === "ore" ? { ...n, ...set } : n));
  const text = copyText({ ...plan, nodes }, new Set(["ore"]))!;
  expect(paste(text)!.plan.nodes[3]).toMatchObject(set);
  const broken = [
    text.replace('"ppm":false', '"ppm":0'),
    text.replace('"clock":"250"', '"clock":250'),
    text.replace('"shards":1', '"shards":-1'),
    text.replace('"title":"North"', '"title":1'),
    text.replace('"autoRound":false', '"autoRound":"no"'),
  ];
  expect(broken.filter((t) => paste(t) !== null)).toEqual([]);
});
