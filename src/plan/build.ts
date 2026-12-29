/** Checking off what is built in the game. Pure, like `operations`. */

import type { Summary } from "../ipc/types";
import * as q from "../lib/fraction";
import { withContents } from "./operations";
import type { CalcResult, Plan, PlanNode, PortRef } from "./types";

export interface Progress {
  built: number;
  all: number;
}

export const isBuilt = (progress?: Progress) =>
  !!progress?.all && progress.built === progress.all;

/** Outposts only hold what there is to build. */
export const isMachine = ({ kind }: PlanNode) => kind.type !== "outpost";

/** Finds the canvas an end lies on, as `canvasOf` does, for many ends. */
export function canvasFinder(nodes: PlanNode[]) {
  const parents = new Map(nodes.map((n) => [n.id, n.parent]));
  return (end: PortRef) =>
    end.inside ? end.node : (parents.get(end.node) ?? null);
}

/**
 * How much of the machines and lines on each canvas is built, along with those
 * in the outposts on it; `null` is the whole factory.
 */
export function progress(plan: Plan) {
  const parents = new Map(plan.nodes.map((n) => [n.id, n.parent]));
  const canvas = canvasFinder(plan.nodes);
  const none = () => ({
    machines: { built: 0, all: 0 },
    lines: { built: 0, all: 0 },
  });
  const all = new Map<string | null, Record<"machines" | "lines", Progress>>([
    [null, none()],
  ]);
  for (const n of plan.nodes) if (!isMachine(n)) all.set(n.id, none());
  const count = (
    kind: "machines" | "lines",
    level: string | null,
    built: boolean,
  ) => {
    for (let at = level; ; at = parents.get(at) ?? null) {
      const tally = all.get(at)![kind];
      tally.all++;
      if (built) tally.built++;
      if (at === null) return;
    }
  };
  for (const n of plan.nodes) {
    if (isMachine(n)) count("machines", n.parent, !!n.built);
  }
  for (const c of plan.connections) count("lines", canvas(c.from), !!c.built);
  return all;
}

const mark = <T extends { built?: true }>(item: T, built: boolean): T => {
  if (!!item.built === built) return item;
  const next = { ...item, built: true as const };
  if (!built) delete (next as T).built;
  return next;
};

/**
 * Check off a machine or line, or all in an outpost; when all of it is built
 * already, the other way around.
 */
export function toggleBuilt(
  plan: Plan,
  type: "node" | "connection",
  id: string,
): Plan {
  const inside = withContents(plan.nodes, new Set(type === "node" ? [id] : []));
  const canvas = canvasFinder(plan.nodes);
  const nodes = plan.nodes.filter((n) => inside.has(n.id) && isMachine(n));
  const lines = plan.connections.filter((c) => {
    if (type === "connection") return c.id === id;
    const level = canvas(c.from);
    return level !== null && inside.has(level);
  });
  const items = new Set([...nodes, ...lines]);
  if (!items.size) return plan;
  const built = ![...items].every((item) => item.built);
  return {
    ...plan,
    nodes: plan.nodes.map((n) => (items.has(n) ? mark(n, built) : n)),
    connections: plan.connections.map((c) =>
      items.has(c) ? mark(c, built) : c,
    ),
  };
}

/**
 * Finds how many whole machines a node is, in all copies of the blueprints it
 * is in; `null` where the calculation has no number.
 */
export function machineCounter(
  nodes: PlanNode[],
  result: CalcResult | null,
  machines: Summary["nodes"],
) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const whole = (amount: string | null | undefined) => {
    const parsed = q.parse(amount);
    return parsed && q.ceil(parsed);
  };
  return (node: PlanNode): bigint | null => {
    const { type } = node.kind;
    // The number of any other node is what goes through it: it is one thing.
    const counted = type === "recipe" || type === "sink" || type === "depot";
    let count = counted ? whole(machines[node.id]?.count) : 1n;
    for (let at = node.parent; at !== null; at = byId.get(at)!.parent) {
      const { kind } = byId.get(at)!;
      if (kind.type !== "outpost" || !kind.blueprint) continue;
      const copies = whole(result?.values[at]);
      count = count === null || copies === null ? null : count * copies;
    }
    return count;
  };
}
