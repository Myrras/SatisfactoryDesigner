/**
 * A plan as a Yjs document, so that two people can change it at once. Every
 * field of a machine or connection is on its own: changes to different ones
 * both stay, and of two changes to the same one both sides keep the same.
 *
 * What a friend sends is not trusted: `readPlan` takes over only what it knows,
 * and makes a valid plan of whatever is there. It decides that from the
 * document alone, so both sides get the same plan. The document itself stays as
 * it is: a line to a deleted machine comes back when that deletion is undone.
 */

import * as Y from "yjs";

import { portSide, SPECIALS, spreadParts } from "./operations";
import type {
  Multipliers,
  NodeKind,
  Plan,
  PlanConnection,
  PlanNode,
  Point,
  PortRef,
  StorageMode,
} from "./types";

/** Far more than anyone builds; more is refused. */
const MAX_ITEMS = 20_000;
const MAX_PORTS = 1000;
const MAX_TEXT = 1000;

type Fields = Record<string, unknown>;
type Items = Y.Map<Y.Map<unknown>>;
type Check = (value: unknown) => boolean;

const isText = (v: unknown): v is string =>
  typeof v === "string" && v.length <= MAX_TEXT;
const isNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const isBoolean: Check = (v) => typeof v === "boolean";
const isTrue: Check = (v) => v === true;
const isPort = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) < MAX_PORTS;
const isOrder: Check = (v) =>
  Array.isArray(v) && v.length <= MAX_PORTS && v.every(isPort);
const isObject = (v: unknown): v is Fields =>
  typeof v === "object" && v !== null;

/** What a node can do without. */
const NODE: Record<
  Exclude<keyof PlanNode, "id" | "parent" | "x" | "y" | "limit" | "kind">,
  Check
> = {
  inputOrder: isOrder,
  outputOrder: isOrder,
  ppm: isBoolean,
  machine: isText,
  capacity: isText,
  clock: isText,
  shards: isPort,
  title: isText,
  autoRound: isBoolean,
  built: isTrue,
};
const MULTIPLIERS: Record<keyof Multipliers, Check> = {
  input: isText,
  power: isText,
  spaceElevator: isText,
};
const MODES: Record<StorageMode, true> = {
  partiallyFull: true,
  full: true,
  empty: true,
  inputEqualsOutput: true,
};

const pick = (from: Fields, checks: Record<string, Check>): Fields =>
  Object.fromEntries(
    Object.entries(checks)
      .filter(([key, check]) => check(from[key]))
      .map(([key]) => [key, from[key]]),
  );

function toKind(fields: Fields): NodeKind | null {
  const get = (key: string) => fields[`kind.${key}`];
  const type = get("type");
  switch (type) {
    case "recipe": {
      const recipe = get("recipe");
      return isText(recipe) ? { type, recipe } : null;
    }
    case "storage": {
      const mode = get("mode");
      const known = isText(mode) && Object.keys(MODES).includes(mode);
      return known ? { type, mode: mode as StorageMode } : null;
    }
    case "outpost": {
      const [title, inputs, outputs] = ["title", "inputs", "outputs"].map(get);
      const blueprint = get("blueprint") === true;
      return isText(title) && isPort(inputs) && isPort(outputs)
        ? { type, title, blueprint, inputs, outputs }
        : null;
    }
    case "splurger":
    case "prioritySplurger":
    case "prioritySplitter":
    case "priorityMerger":
    case "sink":
    case "depot":
      return { type };
    default:
      return null;
  }
}

function toNode(id: string, fields: Fields): PlanNode | null {
  const { parent, x, y, limit } = fields;
  const kind = toKind(fields);
  if (!kind || !isNumber(x) || !isNumber(y) || !isText(limit)) return null;
  const at = { id, parent: isText(parent) ? parent : null, x, y };
  return { ...at, limit, kind, ...pick(fields, NODE) };
}

function toEnd(value: unknown): PortRef | null {
  if (!isObject(value) || !isText(value.node) || !isPort(value.port)) {
    return null;
  }
  const { node, port, inside } = value;
  return { node, port, ...(inside === true && { inside }) };
}

function toConnection(id: string, fields: Fields): PlanConnection | null {
  const [from, to] = [toEnd(fields.from), toEnd(fields.to)];
  if (!from || !to || !isText(fields.part)) return null;
  const waypoints = (Array.isArray(fields.waypoints) ? fields.waypoints : [])
    .filter((p): p is Point => isObject(p) && isNumber(p.x) && isNumber(p.y))
    .map(({ x, y }) => ({ x, y }));
  return {
    id,
    from,
    to,
    part: fields.part,
    ...(waypoints.length && { waypoints }),
    ...(fields.built === true && { built: true }),
  };
}

function readItems<T>(
  items: Items,
  read: (id: string, fields: Fields) => T | null,
): T[] {
  const found: { id: string; at: number; item: T }[] = [];
  for (const [id, entry] of items.entries()) {
    if (!(entry instanceof Y.Map) || !id || !isText(id)) continue;
    const fields = entry.toJSON();
    const item = read(id, fields);
    if (item) found.push({ id, at: isNumber(fields.at) ? fields.at : 0, item });
  }
  // Two that were added at the same time have the same place.
  found.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  return found.map(({ item }) => item);
}

/** Up to the top level with what lies in a deleted outpost, or in itself. */
function placeAll(nodes: PlanNode[]) {
  const contents = new Map<string | null, PlanNode[]>();
  const outposts = new Set(
    nodes.filter((n) => n.kind.type === "outpost").map((n) => n.id),
  );
  for (const node of nodes) {
    if (node.parent !== null && !outposts.has(node.parent)) node.parent = null;
    const beside = contents.get(node.parent);
    if (beside) beside.push(node);
    else contents.set(node.parent, [node]);
  }
  const reached = new Set(contents.get(null));
  for (const { id } of reached)
    contents.get(id)?.forEach((n) => reached.add(n));
  for (const node of nodes) if (!reached.has(node)) node.parent = null;
}

/** Each port once, those that were not there yet at the end. */
function mend(order: number[], count: number): number[] | undefined {
  const next = new Set(order.filter((port) => port < count));
  for (let port = 0; port < count; port++) next.add(port);
  return [...next].some((port, i) => port !== i) ? [...next] : undefined;
}

/** What two valid plans can turn into when they are merged. */
function repair(nodes: PlanNode[], connections: PlanConnection[]) {
  placeAll(nodes);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const canvas = ({ node, inside }: PortRef) => {
    const { kind, parent } = byId.get(node)!;
    if (!inside) return parent;
    return kind.type === "outpost" ? node : undefined;
  };
  /*
   * shortcut: a port is known by its number, so a line to an outpost that is
   * made while the other side removes a port before it ends up one port on.
   * Ports need an id of their own to do better.
   */
  const fits = (ref: PortRef, end: "in" | "out") => {
    const { kind } = byId.get(ref.node)!;
    const side = portSide(ref, end);
    if (kind.type === "recipe") return true;
    if (kind.type !== "outpost") return ref.port < SPECIALS[kind.type][side];
    // One side removed the port that the other one just connected.
    const count = side === "in" ? "inputs" : "outputs";
    kind[count] = Math.max(kind[count], ref.port + 1);
    return true;
  };
  const left = connections.filter(({ from, to }) => {
    if (!byId.has(from.node) || !byId.has(to.node)) return false;
    const [a, b] = [canvas(from), canvas(to)];
    if (a === undefined || a !== b) return false;
    return fits(from, "out") && fits(to, "in");
  });
  for (const node of nodes) {
    const { kind } = node;
    for (const [key, side, count] of [
      ["inputOrder", "in", "inputs"],
      ["outputOrder", "out", "outputs"],
    ] as const) {
      const order = node[key];
      if (!order) continue;
      let ports = order.length;
      if (kind.type === "outpost") ports = kind[count];
      else if (kind.type !== "recipe") ports = SPECIALS[kind.type][side];
      const mended = mend(order, ports);
      if (mended) node[key] = mended;
      else delete node[key];
    }
  }
  return left;
}

const mapsOf = (doc: Y.Doc) => ({
  nodes: doc.getMap("nodes") as Items,
  connections: doc.getMap("connections") as Items,
  multipliers: doc.getMap("multipliers"),
});

export function readPlan(doc: Y.Doc): Plan {
  const maps = mapsOf(doc);
  if (maps.nodes.size + maps.connections.size > MAX_ITEMS) {
    throw new Error("the factory is too large");
  }
  const nodes = readItems(maps.nodes, toNode);
  const connections = repair(nodes, readItems(maps.connections, toConnection));
  const multipliers = pick(maps.multipliers.toJSON(), MULTIPLIERS);
  return spreadParts({
    version: 1,
    nodes,
    connections,
    ...(Object.keys(multipliers).length && { multipliers }),
  });
}

/** Set what is new or different, and remove what is gone. */
function writeFields(to: Y.Map<unknown>, old: Fields, next: Fields) {
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) continue;
    if (JSON.stringify(value) !== JSON.stringify(old[key])) to.set(key, value);
  }
  for (const key of Object.keys(old)) {
    if (next[key] === undefined && to.has(key)) to.delete(key);
  }
}

function writeItems<T extends { id: string }>(
  items: Items,
  old: T[],
  next: T[],
  fieldsOf: (item: T) => Fields,
) {
  const gone = new Map(old.map((item) => [item.id, item]));
  let last: number | undefined;
  for (const item of next) {
    const before = gone.get(item.id);
    gone.delete(item.id);
    if (before === item) continue;
    const entry = before && items.get(item.id);
    if (entry) {
      writeFields(entry, fieldsOf(before), fieldsOf(item));
      continue;
    }
    if (last === undefined) {
      last = -1;
      for (const each of items.values()) {
        last = Math.max(last, Number(each.get("at")) || 0);
      }
    }
    const added = new Y.Map<unknown>([["at", ++last]]);
    writeFields(added, {}, fieldsOf(item));
    items.set(item.id, added);
  }
  for (const id of gone.keys()) items.delete(id);
}

/** An outpost's name and number of ports are also fields of their own. */
const nodeFields = ({ id: _, kind, ...rest }: PlanNode): Fields => ({
  ...rest,
  ...Object.fromEntries(
    Object.entries(kind).map(([key, value]) => [`kind.${key}`, value]),
  ),
});
const connectionFields = ({ id: _, ...rest }: PlanConnection): Fields => ({
  ...rest,
});

/** A document, and the plan it stands for. */
export class SharedPlan {
  readonly doc = new Y.Doc();
  /** Of the changes made here only. */
  readonly history: Y.UndoManager;
  /** What the document says, as last read or written. */
  private plan: Plan = { version: 1, nodes: [], connections: [] };

  /** Without a plan it waits for the one of the other side. */
  constructor(plan?: Plan) {
    if (plan) this.write(plan);
    this.history = new Y.UndoManager(Object.values(mapsOf(this.doc)), {
      trackedOrigins: new Set([this]),
      // `stopCapturing` says where a step ends, not the time.
      captureTimeout: Infinity,
    });
  }

  /** Take over what was changed here since the last read or write. */
  write(plan: Plan) {
    const old = this.plan;
    if (plan === old) return;
    this.plan = plan;
    const maps = mapsOf(this.doc);
    this.doc.transact(() => {
      writeItems(maps.nodes, old.nodes, plan.nodes, nodeFields);
      writeItems(
        maps.connections,
        old.connections,
        plan.connections,
        connectionFields,
      );
      writeFields(
        maps.multipliers,
        { ...old.multipliers },
        { ...plan.multipliers },
      );
    }, this);
  }

  read(): Plan {
    this.plan = readPlan(this.doc);
    return this.plan;
  }
}
