/** Pure operations on a `Plan`; every one returns a new plan. */

import type { Recipe } from "../ipc/types";
import type {
  NodeKind,
  Outpost,
  Plan,
  PlanConnection,
  PlanNode,
  PortRef,
} from "./types";

export type Recipes = ReadonlyMap<string, Recipe>;
export type Side = "in" | "out";
export type SpecialType = Exclude<NodeKind["type"], "recipe"> | "blueprint";

export const SPECIALS: Record<
  SpecialType,
  { label: string; icon: string; in: number; out: number; help?: string }
> = {
  splurger: { label: "Splurger", icon: "Conveyor Merger", in: 1, out: 1 },
  prioritySplurger: {
    label: "Priority Splurger",
    icon: "Smart Splitter",
    in: 2,
    out: 2,
  },
  prioritySplitter: {
    label: "Priority Splitter",
    icon: "Smart Splitter",
    in: 1,
    out: 2,
  },
  priorityMerger: {
    label: "Priority Merger",
    icon: "Smart Splitter",
    in: 2,
    out: 1,
  },
  storage: {
    label: "Storage Container",
    icon: "Storage Container",
    in: 1,
    out: 1,
  },
  sink: { label: "AWESOME Sink", icon: "AWESOME Sink", in: 1, out: 0 },
  depot: {
    label: "Dimensional Depot",
    icon: "Dimensional Depot Uploader",
    in: 1,
    out: 0,
  },
  // These start without ports.
  outpost: {
    label: "Outpost",
    icon: "Outpost",
    in: 0,
    out: 0,
    help: "outpost.about",
  },
  blueprint: {
    label: "Blueprint",
    icon: "Blueprint",
    in: 0,
    out: 0,
    help: "blueprint.about",
  },
};

export const emptyPlan: Plan = { version: 1, nodes: [], connections: [] };

export function specialKind(type: SpecialType): NodeKind {
  if (type === "outpost" || type === "blueprint") {
    const blueprint = type === "blueprint";
    return { type: "outpost", title: "", blueprint, inputs: 0, outputs: 0 };
  }
  return type === "storage" ? { type, mode: "partiallyFull" } : { type };
}

export function hasLimit(kind: NodeKind): boolean {
  return (
    kind.type === "recipe" ||
    kind.type === "sink" ||
    kind.type === "depot" ||
    (kind.type === "outpost" && kind.blueprint)
  );
}

/**
 * The outposts on the way from the top level to `level`, which is the last.
 * `null` if it is not there: a friend can be in one that is new, or was deleted.
 */
export function outpostsTo(nodes: PlanNode[], level: string | null) {
  const way: PlanNode[] = [];
  for (let id = level; id !== null; id = way[0].parent) {
    const outpost = nodes.find((n) => n.id === id);
    if (!outpost) return null;
    way.unshift(outpost);
  }
  return way;
}

const LIMIT =
  /^(?:(\d*\.?\d+)(?:\s*\/\s*(\d*\.?\d+))?|\d+\s+\d+\s*\/\s*(\d+))$/;

/** Empty, `6`, `1.2`, `6/5`, `1 1/5` or `4.32/3.6`. */
export function isValidLimit(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const match = LIMIT.exec(trimmed);
  const denominator = match?.[2] ?? match?.[3];
  return !!match && (denominator === undefined || Number(denominator) !== 0);
}

const opposite = (side: Side): Side => (side === "in" ? "out" : "in");

/**
 * The side of the node its port is on. `end` is what the port does on its
 * canvas: an outpost's input gives parts ("out") on the canvas inside.
 */
export const portSide = ({ inside }: Pick<PortRef, "inside">, end: Side) =>
  inside ? opposite(end) : end;

const samePort = (a: PortRef, b: PortRef) =>
  a.node === b.node && a.port === b.port && a.inside === b.inside;

const findNode = (plan: Plan, id: string) =>
  plan.nodes.find((n) => n.id === id);

/** The canvas an end lies on: an outpost, or `null` for the top level. */
export const canvasOf = (nodes: PlanNode[], end: PortRef) =>
  end.inside ? end.node : nodes.find((n) => n.id === end.node)?.parent;

/** How many ports a node has on one side. */
export function portCount(
  kind: NodeKind,
  recipes: Recipes,
  side: Side,
): number {
  if (kind.type === "outpost") {
    return side === "in" ? kind.inputs : kind.outputs;
  }
  if (kind.type !== "recipe") return SPECIALS[kind.type][side];
  const recipe = recipes.get(kind.recipe);
  return recipe?.[side === "in" ? "inputs" : "outputs"].length ?? 0;
}

/** The port numbers of one side from top to bottom. */
export function portOrder(node: PlanNode, side: Side, count: number): number[] {
  const order = side === "in" ? node.inputOrder : node.outputOrder;
  // A changed recipe can leave an order that no longer fits.
  return order?.length === count
    ? order
    : Array.from({ length: count }, (_, port) => port);
}

/** The node with this order, left out when it is the normal one. */
export function withOrder(
  node: PlanNode,
  side: Side,
  order: number[],
): PlanNode {
  const key = side === "in" ? "inputOrder" : "outputOrder";
  const next = { ...node, [key]: order };
  if (order.every((port, i) => port === i)) delete next[key];
  return next;
}

/** Put a port where `onto` is, the ones between move up or down. */
export function movePort(
  plan: Plan,
  recipes: Recipes,
  id: string,
  side: Side,
  port: number,
  onto: number,
): Plan {
  const node = findNode(plan, id);
  if (!node) return plan;
  const order = [...portOrder(node, side, portCount(node.kind, recipes, side))];
  const [from, to] = [order.indexOf(port), order.indexOf(onto)];
  if (from < 0 || to < 0 || from === to) return plan;
  order.splice(to, 0, ...order.splice(from, 1));
  return {
    ...plan,
    nodes: plan.nodes.map((n) => (n === node ? withOrder(n, side, order) : n)),
  };
}

/**
 * What shares one part: an outpost's port with its two faces, or a whole other
 * special node. `null` for a machine, where the recipe decides.
 */
function carrier(kind: NodeKind, ref: PortRef, end: Side): string | null {
  if (kind.type === "recipe") return null;
  if (kind.type !== "outpost") return ref.node;
  return `${ref.node}:${portSide(ref, end)}:${ref.port}`;
}

/**
 * The part a port carries as this end of a connection: `""` for a special node
 * that has none yet, `undefined` if there is no such port. A special node takes
 * its part from its connections, so it is free again when the last one goes.
 */
export function partAt(
  plan: Plan,
  recipes: Recipes,
  ref: PortRef,
  end: Side,
): string | undefined {
  const { node, port } = ref;
  const kind = findNode(plan, node)?.kind;
  if (!kind || (ref.inside && kind.type !== "outpost")) return;
  const side = portSide(ref, end);
  if (port < 0 || port >= portCount(kind, recipes, side)) return;
  if (kind.type === "recipe") {
    const recipe = recipes.get(kind.recipe);
    return recipe?.[side === "in" ? "inputs" : "outputs"][port].part;
  }
  const own = carrier(kind, ref, end);
  const linked = (c: PortRef, at: Side) =>
    c.node === node && carrier(kind, c, at) === own;
  return (
    plan.connections.find(
      (c) => c.part && (linked(c.from, "out") || linked(c.to, "in")),
    )?.part ?? ""
  );
}

/** The part a new connection would carry, `null` if the ports don't fit. */
export function connectionPart(
  plan: Plan,
  recipes: Recipes,
  from: PortRef,
  to: PortRef,
): string | null {
  if (canvasOf(plan.nodes, from) !== canvasOf(plan.nodes, to)) return null;
  const a = partAt(plan, recipes, from, "out");
  const b = partAt(plan, recipes, to, "in");
  if (a === undefined || b === undefined || (a && b && a !== b)) return null;
  return a || b;
}

/**
 * First port of a new node on `side` that takes `part`, `-1` if none does. A new
 * outpost gets a port for it, see `connectNewPort`.
 */
export function matchingPort(
  kind: NodeKind,
  recipes: Recipes,
  part: string,
  side: Side,
): number {
  if (kind.type === "outpost") return 0;
  if (kind.type !== "recipe") return SPECIALS[kind.type][side] ? 0 : -1;
  const recipe = recipes.get(kind.recipe);
  const ports = recipe?.[side === "in" ? "inputs" : "outputs"] ?? [];
  return ports.findIndex((p) => !part || p.part === part);
}

/** Give part-less connections the part of the special nodes they link. */
export function spreadParts(plan: Plan): Plan {
  const kinds = new Map(plan.nodes.map((n) => [n.id, n.kind]));
  const key = (ref: PortRef, end: Side) =>
    carrier(kinds.get(ref.node)!, ref, end) ?? "";
  let { connections } = plan;
  for (let changed = true; changed;) {
    const known = new Map<string, string>();
    for (const c of connections) {
      if (!c.part) continue;
      known.set(key(c.from, "out"), c.part).set(key(c.to, "in"), c.part);
    }
    known.delete(""); // Machines don't spread a part.
    changed = false;
    connections = connections.map((c) => {
      const part =
        c.part || known.get(key(c.from, "out")) || known.get(key(c.to, "in"));
      if (!part || part === c.part) return c;
      changed = true;
      return { ...c, part };
    });
  }
  return { ...plan, connections };
}

export function addNode(
  plan: Plan,
  id: string,
  kind: NodeKind,
  x: number,
  y: number,
  parent: string | null = null,
): Plan {
  const node = { id, parent, x, y, limit: "", kind };
  return { ...plan, nodes: [...plan.nodes, node] };
}

/** As `misfit` in the backend: a recipe at one of its ends has changed. */
function isMisfit(plan: Plan, recipes: Recipes, c: PlanConnection): boolean {
  const wrong = (ref: PortRef, end: Side) => {
    const kind = findNode(plan, ref.node)?.kind;
    if (kind?.type !== "recipe" || !recipes.has(kind.recipe)) return false;
    const own = partAt(plan, recipes, ref, end);
    return own === undefined || (!!c.part && own !== c.part);
  };
  return wrong(c.from, "out") || wrong(c.to, "in");
}

/**
 * Without these connections. Where one that no longer fits brought its part to
 * special nodes that no recipe is connected to now, they are free again: that
 * part would keep the right one out.
 */
function without(
  plan: Plan,
  recipes: Recipes,
  gone: (c: PlanConnection) => boolean,
): Plan {
  const kinds = new Map(plan.nodes.map((n) => [n.id, n.kind]));
  /** `null` is a recipe. */
  const ends = (c: PlanConnection) => [
    carrier(kinds.get(c.from.node)!, c.from, "out"),
    carrier(kinds.get(c.to.node)!, c.to, "in"),
  ];
  /** With all that hangs together with these through `lines`. */
  const reach = (from: (string | null)[], lines: PlanConnection[]) => {
    const all = new Set(from);
    // A set also visits what is added on the way.
    for (const at of all) {
      if (at === null) continue;
      for (const both of lines.map(ends)) {
        if (both.includes(at)) both.forEach((end) => all.add(end));
      }
    }
    return all;
  };
  const removed = plan.connections.filter(gone);
  const left = plan.connections.filter((c) => !gone(c));
  const misfits = removed.filter((c) => isMisfit(plan, recipes, c));
  // The part can have come through what is removed along with it.
  const freed = new Set<string | null>();
  for (const start of reach(misfits.flatMap(ends), removed)) {
    if (start === null || freed.has(start)) continue;
    const reached = reach([start], left);
    if (!reached.has(null)) reached.forEach((end) => freed.add(end));
  }
  return {
    ...plan,
    connections: left.map((c) =>
      c.part && ends(c).some((end) => freed.has(end)) ? { ...c, part: "" } : c,
    ),
  };
}

export function disconnect(plan: Plan, recipes: Recipes, id: string): Plan {
  return without(plan, recipes, (c) => c.id === id);
}

/**
 * An import numbers the ports of a recipe that the game data lack itself. For
 * recipes that `now` has and `was` lacks, move the connections to the ports
 * with their parts. One that would get in the place of another stays.
 */
export function settlePorts(plan: Plan, was: Recipes, now: Recipes): Plan {
  const kinds = new Map(plan.nodes.map((n) => [n.id, n.kind]));
  const settle = (ref: PortRef, part: string, side: Side) => {
    const kind = kinds.get(ref.node);
    if (!part || kind?.type !== "recipe" || was.has(kind.recipe)) return ref;
    const port = matchingPort(kind, now, part, side);
    return port < 0 || port === ref.port ? ref : { ...ref, port };
  };
  const old = plan.connections;
  const next = old.map((c) => {
    const from = settle(c.from, c.part, "out");
    const to = settle(c.to, c.part, "in");
    return from === c.from && to === c.to ? c : { ...c, from, to };
  });
  const moved = (c: PlanConnection, i: number) => c !== old[i];
  const place = ({ from, to }: PlanConnection) =>
    JSON.stringify([
      from.node,
      from.port,
      from.inside,
      to.node,
      to.port,
      to.inside,
    ]);
  // One that stays after all can be in the way of another.
  for (let again = true; again;) {
    again = false;
    const taken = new Set(next.filter((c, i) => !moved(c, i)).map(place));
    next.forEach((c, i) => {
      if (!moved(c, i)) return;
      if (taken.has(place(c))) {
        next[i] = old[i];
        again = true;
      }
      taken.add(place(c));
    });
  }
  return next.some(moved) ? { ...plan, connections: next } : plan;
}

/**
 * Connect an output to an input. Connecting two ports that are already
 * connected removes that connection; ports that don't fit change nothing.
 */
export function connect(
  plan: Plan,
  recipes: Recipes,
  id: string,
  from: PortRef,
  to: PortRef,
): Plan {
  const existing = plan.connections.find(
    (c) => samePort(c.from, from) && samePort(c.to, to),
  );
  if (existing) return disconnect(plan, recipes, existing.id);

  const part = connectionPart(plan, recipes, from, to);
  if (part === null) return plan;
  return spreadParts({
    ...plan,
    connections: [...plan.connections, { id, from, to, part }],
  });
}

/** The ids with everything that sits in them, however deep. */
export function withContents(
  nodes: PlanNode[],
  ids: ReadonlySet<string>,
): Set<string> {
  const all = new Set(ids);
  // A set also visits what is added on the way.
  for (const id of all) {
    for (const n of nodes) if (n.parent === id) all.add(n.id);
  }
  return all;
}

export function removeNodes(
  plan: Plan,
  recipes: Recipes,
  chosen: ReadonlySet<string>,
): Plan {
  const ids = withContents(plan.nodes, chosen);
  const gone = (c: PlanConnection) =>
    ids.has(c.from.node) || ids.has(c.to.node);
  return {
    ...without(plan, recipes, gone),
    nodes: plan.nodes.filter((n) => !ids.has(n.id)),
  };
}

function patchNode(
  plan: Plan,
  id: string,
  patch: { limit: string } | { kind: NodeKind },
): Plan {
  let changed = false;
  const nodes = plan.nodes.map((n) => {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (n.id !== id || keys.every((k) => n[k] === patch[k])) return n;
    changed = true;
    return { ...n, ...patch };
  });
  // The same plan when nothing changed, so that it makes no undo step.
  return changed ? { ...plan, nodes } : plan;
}

export function setLimit(plan: Plan, id: string, limit: string): Plan {
  return patchNode(plan, id, { limit });
}

export function patchOutpost(
  plan: Plan,
  id: string,
  patch: Partial<Outpost>,
): Plan {
  const kind = findNode(plan, id)?.kind;
  if (kind?.type !== "outpost") return plan;
  const keys = Object.keys(patch) as (keyof Outpost)[];
  if (keys.every((k) => kind[k] === patch[k])) return plan;
  return patchNode(plan, id, { kind: { ...kind, ...patch } });
}

const resize = (plan: Plan, id: string, side: Side, by: number): Plan => {
  const kind = findNode(plan, id)?.kind;
  if (kind?.type !== "outpost") return plan;
  const key = side === "in" ? "inputs" : "outputs";
  return patchOutpost(plan, id, { [key]: kind[key] + by });
};

/** Change the order of an outpost's ports along with their number. */
const reorder = (
  plan: Plan,
  id: string,
  side: Side,
  change: (order: number[]) => number[],
): Plan => {
  const node = findNode(plan, id);
  const order = side === "in" ? node?.inputOrder : node?.outputOrder;
  if (!node || !order) return plan;
  const next = withOrder(node, side, change(order));
  return { ...plan, nodes: plan.nodes.map((n) => (n === node ? next : n)) };
};

export const addPort = (plan: Plan, id: string, side: Side) =>
  reorder(resize(plan, id, side, 1), id, side, (order) => [
    ...order,
    order.length,
  ]);

/** Remove an outpost's port with its connections on both faces. */
export function removePort(
  plan: Plan,
  recipes: Recipes,
  id: string,
  side: Side,
  port: number,
): Plan {
  const onSide = (ref: PortRef, end: Side) =>
    ref.node === id && portSide(ref, end) === side;
  const renumber = (ref: PortRef, end: Side) =>
    onSide(ref, end) && ref.port > port ? { ...ref, port: ref.port - 1 } : ref;
  const gone = (ref: PortRef, end: Side) =>
    onSide(ref, end) && ref.port === port;
  const left = reorder(resize(plan, id, side, -1), id, side, (order) =>
    order.filter((p) => p !== port).map((p) => (p > port ? p - 1 : p)),
  );
  const { connections } = without(
    plan,
    recipes,
    (c) => gone(c.from, "out") || gone(c.to, "in"),
  );
  return {
    ...left,
    connections: connections.map((c) => ({
      ...c,
      from: renumber(c.from, "out"),
      to: renumber(c.to, "in"),
    })),
  };
}

/**
 * Give an outpost a new port and connect it, on the inner or outer face, to the
 * port `other`, which is the `end` of the connection. Changes nothing if those
 * don't fit.
 */
export function connectNewPort(
  plan: Plan,
  recipes: Recipes,
  id: string,
  other: PortRef,
  end: Side,
  outpost: { node: string; inside?: true },
): Plan {
  const kind = findNode(plan, outpost.node)?.kind;
  if (kind?.type !== "outpost") return plan;
  const side = portSide(outpost, opposite(end));
  const added = addPort(plan, outpost.node, side);
  const next = { ...outpost, port: portCount(kind, recipes, side) };
  const [from, to] = end === "out" ? [other, next] : [next, other];
  const connected = connect(added, recipes, id, from, to);
  return connected === added ? plan : connected;
}

/**
 * Move nodes of one canvas into a new outpost `id` in their middle. Connections
 * that cross its border go through ports, without linking anything that was not
 * linked before.
 */
export function groupNodes(
  plan: Plan,
  chosen: ReadonlySet<string>,
  id: string,
  newId: () => string,
): Plan {
  const grouped = plan.nodes.filter((n) => chosen.has(n.id));
  if (!grouped.length) return plan;
  const { parent } = grouped[0];
  const middle = (all: number[]) => (Math.min(...all) + Math.max(...all)) / 2;
  const height = new Map(grouped.map((n) => [n.id, n.y]));
  const innerY = ({ from, to }: PlanConnection) =>
    (height.get(from.node) ?? 0) + (height.get(to.node) ?? 0);

  const crossing = plan.connections
    .filter(
      (c) =>
        height.has(c.from.node) !== height.has(c.to.node) &&
        canvasOf(plan.nodes, c.from) === parent,
    )
    // From top to bottom, so that the lines cross less.
    .sort((a, b) => innerY(a) - innerY(b));

  const name = (ref: PortRef, end: Side) =>
    `${end}:${ref.port}:${ref.inside ?? ""}:${ref.node}`;
  const uses = new Map<string, number>();
  for (const c of crossing) {
    for (const end of [name(c.from, "out"), name(c.to, "in")]) {
      uses.set(end, (uses.get(end) ?? 0) + 1);
    }
  }

  /** What each new port stands for: the end its connections share. */
  const ports: Record<Side, string[]> = { in: [], out: [] };
  const links = new Map<string, PlanConnection>();
  const link = (link: Omit<PlanConnection, "id">) => {
    const key = `${name(link.from, "out")} ${name(link.to, "in")}`;
    const known = links.get(key);
    if (!known) links.set(key, { id: newId(), ...link });
    // One line for several is built once all of those are.
    else if (!link.built) delete known.built;
  };
  for (const { from, to, part, waypoints, built } of crossing) {
    const [a, b] = [name(from, "out"), name(to, "in")];
    const shared = uses.get(a)! >= uses.get(b)! ? a : b;
    const side = height.has(to.node) ? "in" : "out";
    if (!ports[side].includes(shared)) ports[side].push(shared);
    const outer: PortRef = { node: id, port: ports[side].indexOf(shared) };
    const inner: PortRef = { ...outer, inside: true };
    // The waypoints stay on the outer canvas, where they were laid out.
    const points = waypoints && { waypoints };
    const line = { part, ...(built && { built }) };
    if (side === "in") {
      link({ from, to: outer, ...line, ...points });
      link({ from: inner, to, ...line });
    } else {
      link({ from, to: inner, ...line });
      link({ from: outer, to, ...line, ...points });
    }
  }

  const outpost: PlanNode = {
    id,
    parent,
    x: middle(grouped.map((n) => n.x)),
    y: middle(grouped.map((n) => n.y)),
    limit: "",
    kind: {
      type: "outpost",
      title: "",
      blueprint: false,
      inputs: ports.in.length,
      outputs: ports.out.length,
    },
  };
  const crossed = new Set(crossing);
  return {
    ...plan,
    nodes: [
      ...plan.nodes.map((n) => (height.has(n.id) ? { ...n, parent: id } : n)),
      outpost,
    ],
    connections: [
      ...plan.connections.filter((c) => !crossed.has(c)),
      ...links.values(),
    ],
  };
}
