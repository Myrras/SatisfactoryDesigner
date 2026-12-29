/** Machines as JSON text for the system clipboard. */

import {
  canvasOf,
  portCount,
  portSide,
  SPECIALS,
  withContents,
  type Side,
} from "./operations";
import type {
  NodeKind,
  Plan,
  PlanConnection,
  PlanNode,
  Point,
  PortRef,
} from "./types";

/** Tells our text apart from anything else on the clipboard. */
const MARK = "satisfactory-designer";

/**
 * The chosen nodes, all that sits in them and the connections between them,
 * `null` if none.
 */
export function copyText(
  plan: Plan,
  chosen: ReadonlySet<string>,
): string | null {
  const ids = withContents(plan.nodes, chosen);
  const nodes = plan.nodes
    .filter((n) => ids.has(n.id))
    .map((n) => (chosen.has(n.id) ? { ...n, parent: null } : n));
  if (!nodes.length) return null;
  const connections = plan.connections.filter(
    (c) => ids.has(c.from.node) && ids.has(c.to.node),
  );
  return planText({ nodes, connections });
}

/** All of a plan, as if it was copied. */
export const planText = ({ nodes, connections }: Omit<Plan, "version">) =>
  JSON.stringify({ app: MARK, version: 1, nodes, connections });

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null;

/** `>>> 0` keeps whole numbers that fit the backend's `u32`. */
const isCount = (value: unknown): value is number =>
  typeof value === "number" && value >>> 0 === value;

/** Each port number once. */
const isOrder = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  new Set(value).size === value.length &&
  value.every((port) => isCount(port) && port < value.length);

/*
 * The parsers copy known fields only: the save refuses anything extra. They
 * leave out `built`, because a copy still has to be.
 */

function parseKind(kind: unknown): NodeKind | null {
  if (!isObject(kind) || typeof kind.type !== "string") return null;
  const { type, recipe, mode, title, blueprint, inputs, outputs } = kind;
  if (type === "recipe") {
    return typeof recipe === "string" ? { type, recipe } : null;
  }
  if (type === "outpost") {
    if (typeof title !== "string" || typeof blueprint !== "boolean")
      return null;
    return isCount(inputs) && isCount(outputs)
      ? { type, title, blueprint, inputs, outputs }
      : null;
  }
  if (type === "blueprint" || !Object.keys(SPECIALS).includes(type)) {
    return null;
  }
  if (type !== "storage") return { type } as NodeKind;
  return mode === "partiallyFull" ||
    mode === "full" ||
    mode === "empty" ||
    mode === "inputEqualsOutput"
    ? { type, mode }
    : null;
}

function parseNode(node: unknown): PlanNode | null {
  if (!isObject(node)) return null;
  const { id, parent, x, y, limit } = node;
  const kind = parseKind(node.kind);
  if (!kind || typeof id !== "string" || typeof limit !== "string") return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (parent !== null && typeof parent !== "string") return null;
  const parsed: PlanNode = {
    id,
    parent,
    x: x as number,
    y: y as number,
    limit,
    kind,
  };
  for (const key of ["inputOrder", "outputOrder"] as const) {
    const order = node[key];
    if (order === undefined) continue;
    if (!isOrder(order)) return null;
    parsed[key] = order;
  }
  for (const key of ["machine", "capacity", "clock", "title"] as const) {
    const text = node[key];
    if (text === undefined) continue;
    if (typeof text !== "string") return null;
    parsed[key] = text;
  }
  const { shards } = node;
  for (const key of ["ppm", "autoRound"] as const) {
    const flag = node[key];
    if (flag === undefined) continue;
    if (typeof flag !== "boolean") return null;
    parsed[key] = flag;
  }
  if (shards !== undefined) {
    if (!isCount(shards)) return null;
    parsed.shards = shards;
  }
  return parsed;
}

function parsePort(end: unknown): PortRef | null {
  if (!isObject(end)) return null;
  const { node, port, inside } = end;
  if (typeof node !== "string" || !isCount(port)) return null;
  return inside === true ? { node, port, inside } : { node, port };
}

/** `[]` for none, `null` for something else. */
function parseWaypoints(points: unknown = []): Point[] | null {
  if (!Array.isArray(points)) return null;
  const parsed = points.map((p: unknown) =>
    isObject(p) && Number.isFinite(p.x) && Number.isFinite(p.y)
      ? { x: p.x as number, y: p.y as number }
      : null,
  );
  return parsed.every((p) => p !== null) ? parsed : null;
}

function parseConnection(c: unknown): PlanConnection | null {
  if (!isObject(c) || typeof c.part !== "string") return null;
  const from = parsePort(c.from);
  const to = parsePort(c.to);
  const waypoints = parseWaypoints(c.waypoints);
  if (!from || !to || !waypoints) return null;
  const parsed = { id: "", from, to, part: c.part };
  return waypoints.length ? { ...parsed, waypoints } : parsed;
}

/** Whether everything lies in outposts and on ports that are there. */
function fits({ nodes, connections }: Omit<Plan, "version">): boolean {
  const kinds = new Map(nodes.map((n) => [n.id, n.kind]));
  const top = new Set(nodes.filter((n) => n.parent === null).map((n) => n.id));
  // A cycle, or a missing outpost, cannot be reached from the top.
  if (withContents(nodes, top).size !== nodes.length) return false;
  if (
    nodes.some(
      (n) => n.parent !== null && kinds.get(n.parent)?.type !== "outpost",
    )
  ) {
    return false;
  }
  // As the backend: an order lists all ports, where their number is known here.
  const misordered = nodes.some(({ kind, inputOrder, outputOrder }) =>
    kind.type === "recipe"
      ? false
      : (inputOrder &&
          inputOrder.length !== portCount(kind, new Map(), "in")) ||
        (outputOrder &&
          outputOrder.length !== portCount(kind, new Map(), "out")),
  );
  if (misordered) return false;
  const hasPort = (ref: PortRef, end: Side) => {
    const kind = kinds.get(ref.node);
    if (!kind || (ref.inside && kind.type !== "outpost")) return false;
    // How many ports a recipe has is unknown here, as in the backend.
    if (kind.type === "recipe") return true;
    return ref.port < portCount(kind, new Map(), portSide(ref, end));
  };
  return connections.every(
    ({ from, to }) =>
      hasPort(from, "out") &&
      hasPort(to, "in") &&
      canvasOf(nodes, from) === canvasOf(nodes, to),
  );
}

function parse(text: string): Omit<Plan, "version"> | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(data) || data.app !== MARK || data.version !== 1) return null;
  if (!Array.isArray(data.nodes) || !Array.isArray(data.connections)) {
    return null;
  }

  const nodes = data.nodes.map(parseNode);
  if (!nodes.length || !nodes.every((n) => n !== null)) return null;
  const ids = new Set(nodes.map((n) => n.id));
  if (ids.size !== nodes.length) return null;

  const connections = data.connections.map(parseConnection);
  if (!connections.every((c) => c !== null)) return null;
  return fits({ nodes, connections }) ? { nodes, connections } : null;
}

/**
 * Add copied machines to the canvas of `parent` under new ids, the top left one
 * at `at`. `null` if the text is not ours. Returns the ids on that canvas.
 */
export function pasteText(
  plan: Plan,
  text: string,
  at: { x: number; y: number },
  newId: () => string,
  parent: string | null = null,
): { plan: Plan; ids: string[] } | null {
  const copied = parse(text);
  if (!copied) return null;

  const roots = copied.nodes.filter((n) => n.parent === null);
  const left = Math.min(...roots.map((n) => n.x));
  const top = Math.min(...roots.map((n) => n.y));
  const ids = new Map(copied.nodes.map((n) => [n.id, newId()]));
  const nodes = copied.nodes.map((n) =>
    n.parent === null
      ? {
          ...n,
          id: ids.get(n.id)!,
          parent,
          x: at.x + n.x - left,
          y: at.y + n.y - top,
        }
      : { ...n, id: ids.get(n.id)!, parent: ids.get(n.parent)! },
  );
  const connections = copied.connections.map((c) => {
    const { from, to, waypoints } = c;
    const next: PlanConnection = {
      ...c,
      id: newId(),
      from: { ...from, node: ids.get(from.node)! },
      to: { ...to, node: ids.get(to.node)! },
    };
    // On the canvas pasted to, the waypoints shift with the machines.
    if (waypoints && canvasOf(copied.nodes, from) === null) {
      next.waypoints = waypoints.map((p) => ({
        x: at.x + p.x - left,
        y: at.y + p.y - top,
      }));
    }
    return next;
  });
  return {
    plan: {
      ...plan,
      nodes: [...plan.nodes, ...nodes],
      connections: [...plan.connections, ...connections],
    },
    ids: roots.map((n) => ids.get(n.id)!),
  };
}
