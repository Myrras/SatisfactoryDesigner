import { expect, test } from "vitest";

import type { Recipe } from "../ipc/types";
import { copyText, pasteText } from "./clipboard";
import {
  addNode,
  addPort,
  connect,
  connectNewPort,
  disconnect,
  emptyPlan,
  groupNodes,
  partAt,
  patchOutpost,
  removeNodes,
  removePort,
  specialKind,
} from "./operations";
import type { NodeKind, Plan, PortRef } from "./types";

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
    recipe("Frame", ["Plate", "Ore"], ["Frame"]),
  ].map((r) => [r.name, r]),
);
const made = (name: string): NodeKind => ({ type: "recipe", recipe: name });
const outpost = (inputs: number, outputs: number): NodeKind => ({
  type: "outpost",
  title: "",
  blueprint: false,
  inputs,
  outputs,
});

const outer = (node: string, port = 0): PortRef => ({ node, port });
const inner = (node: string, port = 0): PortRef => ({
  node,
  port,
  inside: true,
});
const link = (p: Plan, id: string, from: PortRef, to: PortRef) => {
  const linked = connect(p, recipes, id, from, to);
  expect(linked.connections, id).toHaveLength(p.connections.length + 1);
  return linked;
};
const add = (
  p: Plan,
  id: string,
  kind: NodeKind,
  parent: string | null = null,
  y = 0,
) => addNode(p, id, kind, 0, y, parent);
const ids = () => {
  let n = 0;
  return () => `new${n++}`;
};

/** `a` holds `b`, which holds a splurger; one line runs through all of it. */
function nested(): Plan {
  let p = add(emptyPlan, "a", outpost(1, 1));
  p = add(p, "b", outpost(1, 1), "a");
  p = add(p, "s", specialKind("splurger"), "b");
  p = link(p, "ab", inner("a"), outer("b"));
  p = link(p, "bs", inner("b"), outer("s"));
  p = link(p, "sb", outer("s"), inner("b"));
  p = link(p, "ba", outer("b"), inner("a"));
  return p;
}

/** Which machine ports feed which, seen through the outposts. */
function flows(plan: Plan): string[] {
  const kinds = new Map(plan.nodes.map((n) => [n.id, n.kind.type]));
  const same = (a: PortRef, b: PortRef) =>
    a.node === b.node && a.port === b.port && a.inside === b.inside;
  const reached = (from: PortRef): PortRef[] =>
    plan.connections
      .filter((c) => same(c.from, from))
      .flatMap(({ to }) => {
        if (kinds.get(to.node) !== "outpost") return [to];
        return reached(
          to.inside ? outer(to.node, to.port) : inner(to.node, to.port),
        );
      });
  const starts = plan.connections
    .map((c) => c.from)
    .filter((from) => kinds.get(from.node) !== "outpost");
  const found = starts.flatMap((from) =>
    reached(from).map(
      (to) => `${from.node}:${from.port} > ${to.node}:${to.port}`,
    ),
  );
  return [...new Set(found)].sort();
}

const cut = (p: Plan, id: string) => disconnect(p, recipes, id);

test("spreads a part through two nested outposts and frees them again", () => {
  let p = nested();
  expect(new Set(p.connections.map((c) => c.part))).toEqual(new Set([""]));

  p = add(p, "ore", made("Ore"));
  p = link(p, "in", outer("ore"), outer("a"));
  expect(new Set(p.connections.map((c) => c.part))).toEqual(new Set(["Ore"]));
  expect(partAt(p, recipes, outer("a"), "out")).toBe("Ore");

  // Its two ports are on their own: the part came through what is inside.
  p = ["sb", "ba"].reduce(cut, p);
  expect(partAt(p, recipes, outer("a"), "out")).toBe("");
  expect(partAt(p, recipes, inner("a"), "out")).toBe("Ore");
  p = ["in", "ab"].reduce(cut, p);
  expect(partAt(p, recipes, outer("a"), "in")).toBe("");
});

test("spreads a part from the inside out, and refuses another one", () => {
  let p = add(nested(), "plate", made("Plate"), "b");
  p = link(p, "x", inner("b"), outer("plate"));
  expect(partAt(p, recipes, outer("a"), "out")).toBe("Ore");
  p = add(p, "frame", made("Frame"));
  expect(connect(p, recipes, "y", outer("a"), outer("frame", 0))).toBe(p);
  link(p, "y", outer("a"), outer("frame", 1));
});

test("connects only on one canvas and existing ports", () => {
  let p = add(nested(), "ore", made("Ore"));
  for (const [from, to] of [
    [outer("ore"), outer("s")],
    [outer("ore"), inner("a")],
    [outer("ore"), outer("a", 1)],
    [outer("a"), inner("a")],
    [inner("ore"), outer("a")],
  ]) {
    expect(connect(p, recipes, "x", from, to)).toBe(p);
  }
  p = add(p, "empty", outpost(1, 1));
  link(p, "x", inner("empty"), inner("empty"));
});

test("makes a port for a dropped connection, on either face", () => {
  let p = add(emptyPlan, "ore", made("Ore"));
  p = add(p, "o", outpost(1, 0));
  p = add(p, "plate", made("Plate"), "o");
  p = connectNewPort(p, recipes, "1", outer("ore"), "out", { node: "o" });
  const face = { node: "o", inside: true } as const;
  p = connectNewPort(p, recipes, "2", outer("plate"), "in", face);
  p = connectNewPort(p, recipes, "3", outer("plate"), "out", face);
  expect(p.nodes[1].kind).toMatchObject({ inputs: 3, outputs: 1 });
  expect(p.connections).toEqual([
    { id: "1", from: outer("ore"), to: outer("o", 1), part: "Ore" },
    { id: "2", from: inner("o", 2), to: outer("plate"), part: "Ore" },
    { id: "3", from: outer("plate"), to: inner("o", 0), part: "Plate" },
  ]);
  // From another canvas: no stray port either.
  expect(connectNewPort(p, recipes, "4", outer("ore"), "out", face)).toBe(p);
});

test("removes a port and renumbers the others on both faces", () => {
  let p = add(emptyPlan, "o", outpost(3, 3));
  for (const i of [0, 1, 2]) {
    p = add(p, `ore${i}`, made("Ore"));
    p = add(p, `sink${i}`, specialKind("sink"));
    p = add(p, `plate${i}`, made("Plate"), "o");
    p = link(p, `in${i}`, outer(`ore${i}`), outer("o", i));
    p = link(p, `inside${i}`, inner("o", i), outer(`plate${i}`));
    p = link(p, `made${i}`, outer(`plate${i}`), inner("o", i));
    p = link(p, `out${i}`, outer("o", i), outer(`sink${i}`));
  }
  const wiring = (q: Plan) =>
    Object.fromEntries(
      q.connections
        .map((c) => [c.id, c.from.node === "o" ? c.from.port : c.to.port])
        .filter(([id]) => !/0$/.test(id as string)),
    );

  const input = removePort(p, recipes, "o", "in", 1);
  expect(input.nodes[0].kind).toMatchObject({ inputs: 2, outputs: 3 });
  expect(input.connections).toHaveLength(10);
  expect(wiring(input)).toEqual({
    ...{ in2: 1, inside2: 1 },
    ...{ made1: 1, out1: 1, made2: 2, out2: 2 },
  });
  const output = removePort(p, recipes, "o", "out", 1);
  expect(wiring(output)).toEqual({
    ...{ made2: 1, out2: 1 },
    ...{ in1: 1, inside1: 1, in2: 2, inside2: 2 },
  });
  expect(flows(input)).toContain("ore2:0 > plate2:0");
});

test("frees what a port passed on from a connection that did not fit", () => {
  let p = add(emptyPlan, "o", outpost(2, 0));
  p = add(p, "ore", made("Ore"));
  for (const id of ["a", "b"]) p = add(p, id, specialKind("splurger"), "o");
  p = link(p, "in", outer("ore"), outer("o"));
  p = link(p, "oa", inner("o"), outer("a"));
  p = link(p, "ab", outer("a"), outer("b"));
  const cutPort = (q: Plan) => removePort(q, recipes, "o", "in", 0).connections;
  expect(cutPort(p)).toMatchObject([{ id: "ab", part: "Ore" }]);
  // An update of the game: it made Slag when this was saved.
  p = {
    ...p,
    connections: p.connections.map((c) => ({ ...c, part: "Slag" })),
  };
  expect(cutPort(p)).toMatchObject([{ id: "ab", part: "" }]);
});

test("deletes an outpost with everything in it", () => {
  let p = add(nested(), "ore", made("Ore"));
  p = link(p, "in", outer("ore"), outer("a"));
  expect(removeNodes(p, recipes, new Set(["a"]))).toEqual(
    add(emptyPlan, "ore", made("Ore")),
  );
  const b = removeNodes(p, recipes, new Set(["b"]));
  expect(b.nodes.map((n) => n.id)).toEqual(["a", "ore"]);
  expect(b.connections.map((c) => c.id)).toEqual(["in"]);
});

test("copies a nested outpost whole, also into itself", () => {
  let p = add(nested(), "ore", made("Ore"));
  p = link(p, "in", outer("ore"), outer("a"));
  const text = copyText(p, new Set(["a", "ore"]))!;
  const pasted = pasteText(p, text, { x: 5, y: 6 }, ids(), "b")!;

  expect(pasted.plan.nodes.slice(0, 4)).toEqual(p.nodes);
  const [a, b, s, ore] = pasted.plan.nodes.slice(4);
  expect([a, b, s, ore].map((n) => n.parent)).toEqual(["b", a.id, b.id, "b"]);
  expect(a).toMatchObject({ x: 5, y: 6 });
  expect(b).toMatchObject({ x: 0, y: 0 });
  expect(pasted.ids).toEqual([a.id, ore.id]);

  const name = new Map([a, b, s, ore].map((n, i) => [n.id, "absO"[i]]));
  const shape = pasted.plan.connections.slice(5).map(({ from, to, part }) =>
    [from, to]
      .map((e) => `${name.get(e.node)}${e.inside ? "*" : ""}`)
      .concat(part)
      .join(" "),
  );
  expect(shape).toEqual([
    "a* b Ore",
    "b* s Ore",
    "s b* Ore",
    "b a* Ore",
    "O a Ore",
  ]);

  // What is copied from inside does not keep the outpost it was in.
  const part = copyText(p, new Set(["b"]))!;
  const top = pasteText(emptyPlan, part, { x: 0, y: 0 }, ids())!.plan;
  expect(top.nodes[0].parent).toBeNull();
  expect(top.connections).toHaveLength(2);
});

test("refuses copied outposts that the save would refuse", () => {
  const text = copyText(nested(), new Set(["a"]))!;
  const broken = [
    text.replace('"parent":"b"', '"parent":"gone"'),
    text.replace('"parent":"a"', '"parent":"b"'),
    text.replace('"parent":"a"', '"parent":"s"'),
    text.replace('"parent":"a"', '"parent":3'),
    text.replace('"inputs":1', '"inputs":0'),
    text.replace('"inputs":1', '"inputs":-1'),
    text.replace('"blueprint":false', '"blueprint":0'),
    text.replace('"title":""', '"title":null'),
    text.replace('"type":"splurger"', '"type":"blueprint"'),
    text.replace(',"inside":true', ""),
    text.replace(
      '{"node":"s","port":0}',
      '{"node":"s","port":0,"inside":true}',
    ),
    text.replace('{"node":"s","port":0}', '{"node":"s","port":1}'),
  ];
  const at = { x: 0, y: 0 };
  expect(broken).not.toContain(text);
  expect(broken.filter((t) => pasteText(emptyPlan, t, at, ids()))).toEqual([]);
  expect(pasteText(emptyPlan, text, at, ids())).not.toBeNull();
});

test("groups into an outpost without changing what feeds what", () => {
  let p = add(emptyPlan, "home", outpost(1, 1));
  const place = (id: string, kind: NodeKind, y: number) => {
    p = add(p, id, kind, "home", y);
  };
  place("ore1", made("Ore"), 0);
  place("ore2", made("Ore"), 100);
  place("plate1", made("Plate"), 0);
  place("plate2", made("Plate"), 100);
  place("deep", outpost(1, 0), 200);
  p = add(p, "sink", specialKind("sink"), "deep");
  place("frame1", made("Frame"), 0);
  place("frame2", made("Frame"), 100);
  p = add(p, "source", made("Ore"));

  const connections: [PortRef, PortRef][] = [
    // Not every ore feeds every plate: that has to stay so.
    [outer("ore1"), outer("plate1")],
    [outer("ore1"), outer("plate2")],
    [outer("ore2"), outer("plate2")],
    [outer("ore2"), outer("frame1", 1)],
    [outer("plate1"), outer("frame1")],
    [outer("plate2"), outer("frame1")],
    [outer("plate2"), outer("frame2")],
    [outer("plate2"), outer("deep")],
    [inner("deep"), outer("sink")],
    [inner("home"), outer("plate1")],
    [outer("source"), outer("home")],
    [outer("frame1"), inner("home")],
  ];
  connections.forEach(([from, to], i) => (p = link(p, `c${i}`, from, to)));

  const chosen = new Set(["plate1", "plate2", "deep"]);
  const grouped = groupNodes(p, chosen, "new", ids());
  expect(flows(grouped)).toEqual(flows(p));
  expect(flows(p)).toHaveLength(9);
  expect(grouped.nodes.slice(-1)[0]).toEqual({
    id: "new",
    parent: "home",
    x: 0,
    y: 100,
    limit: "",
    // In: ore1, plate2 for ore2, and home. Out: plate2, frame1 for plate1.
    kind: outpost(3, 2),
  });
  expect(
    grouped.nodes.filter((n) => n.parent === "new").map((n) => n.id),
  ).toEqual([...chosen]);
  // The file format holds: a copy of it can be pasted.
  const copy = copyText(grouped, new Set(["home", "source"]))!;
  expect(pasteText(emptyPlan, copy, { x: 0, y: 0 }, ids())).not.toBeNull();

  // Shared ports: one for what feeds both, one for what both feed.
  p = ["c2", "c3", "c9", "c6", "c7"].reduce(cut, p);
  const shared = groupNodes(p, new Set(["plate1", "plate2"]), "new", ids());
  expect(shared.nodes.slice(-1)[0].kind).toEqual(outpost(1, 1));
  expect(flows(shared)).toEqual(flows(p));
});

test("changes nothing for an equal title or a node that is no outpost", () => {
  const p = nested();
  expect(patchOutpost(p, "a", { title: "" })).toBe(p);
  expect(patchOutpost(p, "s", { title: "x" })).toBe(p);
  expect(addPort(p, "s", "in")).toBe(p);
  expect(groupNodes(p, new Set(["gone"]), "new", ids())).toBe(p);
});
