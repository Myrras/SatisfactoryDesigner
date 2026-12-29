/** Checking off what is built in the game. Pure, like `operations`. */

import type { NodeSummary, Summary } from "../ipc/types";
import * as q from "../lib/fraction";
import { facts, type Context } from "./machines";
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

/** Per minute. */
export interface Rate {
  part: string;
  /** Counted in m³. */
  fluid: boolean;
  amount: string;
}

/** What to place in the game for one node, in one copy of a blueprint around it. */
export interface ToBuild {
  /**
   * Whole machines, all at the same clock speed; `null` without a number. Left
   * out for a splitter or merger: how many that takes is up to the belts.
   */
  count?: string | null;
  /** Percent to set each of them to, if it can be set. */
  clock?: string;
  /** Such as the purity of the node it stands on. */
  capacity?: string;
  /** Of each. */
  takes: Rate[];
  gives: Rate[];
  /** MW that each of them makes. */
  power?: string;
  /** They cannot run any slower: this is the most of each, and some stand still. */
  most: boolean;
  /** What goes through something that is no machine. */
  through?: Omit<Rate, "amount"> & { amount: string | null };
  /** Copies of a blueprint, if that is no whole number. */
  copies?: string;
}

/** The lowest a clock speed can be set. */
const SLOWEST = q.ONE;

const atLeast = (a: q.Fraction, b: q.Fraction) =>
  a.n * b.d < b.n * a.d ? b : a;

/**
 * As auto round, the optimiser and the build costs have it: the machines are
 * rounded up, and all run at one lower clock speed.
 */
export function toBuild(
  node: PlanNode,
  context: Context,
  fluids: ReadonlySet<string>,
  value: string | null | undefined,
  machines: NodeSummary | undefined,
  ports: Record<"in" | "out", { part: string; amount?: string | null }[]>,
): ToBuild {
  const { type } = node.kind;
  const none = { takes: [], gives: [], most: false };
  if (type === "outpost") {
    const copies = q.parse(value);
    if (!copies) return { ...none, count: null };
    const part = copies.d > 1n ? q.text(copies) : undefined;
    return { ...none, count: `${q.ceil(copies)}`, copies: part };
  }
  if (type !== "recipe" && type !== "sink" && type !== "depot") {
    const storage = type === "storage";
    const [{ part }] = [...ports.in, ...ports.out, { part: "" }];
    // `undefined` without a calculation. What stays in a storage shows apart.
    const through =
      value === undefined || (storage && value === "0")
        ? undefined
        : { part, fluid: fluids.has(part), amount: value };
    return { ...none, count: storage ? "1" : undefined, through };
  }
  const { clockable, capacity } = facts(node, context);
  const needed = q.parse(machines?.count);
  const all = { ...none, capacity: capacity?.name };
  if (!needed) return { ...all, count: null };
  const whole = q.fraction(q.ceil(needed));
  if (!whole.n) return { ...all, count: "0" };

  /** How much of the time each would run at the clock speed it has now. */
  let busy = q.div(needed, whole);
  let clock: string | undefined;
  const now = clockable && q.parse(machines!.clock);
  if (now && now.n) {
    const work = q.mul(now, busy);
    const set = atLeast(work, SLOWEST);
    clock = q.text(set);
    busy = q.div(work, set);
  }
  const of = (total: string | null | undefined) => {
    const amount = q.parse(total);
    return amount?.n ? q.text(q.div(amount, q.mul(whole, busy))) : null;
  };
  const rates = (side: "in" | "out") =>
    ports[side].flatMap(({ part, amount }) => {
      const one = of(amount);
      return one === null
        ? []
        : [{ part, fluid: fluids.has(part), amount: one }];
    });
  const { power } = machines!;
  return {
    ...all,
    count: q.text(whole),
    clock,
    takes: rates("in"),
    gives: rates("out"),
    // What a generator makes goes evenly with its clock speed.
    power: (power?.made && of(power.average)) || undefined,
    most: !q.same(busy, q.ONE),
  };
}

/**
 * Per minute through each mark: items on a Conveyor Belt, and m³ in a Pipeline.
 * From https://satisfactory.wiki.gg/wiki/Conveyor_Belts and .../Pipelines.
 */
export const BELTS = [60, 120, 270, 480, 780, 1200];
export const PIPES = [300, 600];

export interface Line {
  /** How many beside each other. */
  count: number;
  mark: number;
  pipe: boolean;
  /** What one of them can carry. */
  most: number;
}

/** The lowest mark that carries it, and as few beside each other as possible. */
export function lineFor(
  amount: string | null | undefined,
  pipe: boolean,
): Line | null {
  const rate = q.parse(amount);
  if (!rate) return null;
  const marks = pipe ? PIPES : BELTS;
  const top = q.fraction(BigInt(marks[marks.length - 1]));
  const count = q.ceil(q.div(rate, top)) || 1n;
  const mark = marks.findIndex(
    (most) => rate.n <= BigInt(most) * count * rate.d,
  );
  return { count: Number(count), mark: mark + 1, pipe, most: marks[mark] };
}
