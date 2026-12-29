/**
 * What can be set on machines, and what that does to their numbers. Pure, like
 * `operations`; the rates follow `machine` in the backend's `calc.rs`.
 */

import type {
  MachineDefaults,
  MachineInfo,
  Recipe,
  Settings,
} from "../ipc/types";
import * as q from "../lib/fraction";
import type { SnapScope, View } from "./layout";
import { hasLimit, type Recipes } from "./operations";
import type { Multipliers, Plan, PlanNode, StorageMode } from "./types";

export interface Context {
  recipes: Recipes;
  machines: ReadonlyMap<string, MachineInfo>;
  multipliers?: Multipliers;
}

export const STORAGE = "Storage Container";
const STORAGES = [
  STORAGE,
  "Industrial Storage Container",
  "Fluid Buffer",
  "Industrial Fluid Buffer",
];
/** Each mode with the text keys of its name and help. */
export const STORAGE_MODES: [StorageMode, string, string][] = [
  ["partiallyFull", "Partially Full", "storage.partial"],
  ["full", "Full", "storage.full"],
  ["empty", "Empty", "storage.empty"],
  ["inputEqualsOutput", "storage.passThrough", "storage.passThroughHelp"],
];
/** The defaults key of all machines that are no multi-machine. */
export const OTHER = "";
export const SINK = "AWESOME Sink";
export const DEPOT = "Dimensional Depot Uploader";

const MAX_CLOCK = q.fraction(250n);
const HUNDRED = q.fraction(100n);
const ZERO = q.fraction(0n);

/** A clock speed that may be typed. */
export function parseClock(typed: string): q.Fraction | null {
  const clock = q.parse(typed);
  return clock?.n && clock.n <= MAX_CLOCK.n * clock.d ? clock : null;
}

/** What a node has, as set or by default, and what applies to it. */
export function facts(node: PlanNode, { recipes, machines }: Context) {
  const { kind } = node;
  const recipe = kind.type === "recipe" ? recipes.get(kind.recipe) : undefined;
  const base = {
    recipe: recipe?.machine,
    sink: SINK,
    depot: DEPOT,
    storage: STORAGE,
  }[kind.type as string];
  const info = machines.get(base ?? "");
  const variant =
    info?.variants.find((v) => v.name === node.machine) ??
    info?.variants.find((v) => v.default);
  const capacity =
    info?.capacities.find((c) => c.name === node.capacity) ??
    info?.capacities.find((c) => c.default);
  /** Its value can be shown per minute. */
  const rated =
    kind.type === "recipe" || kind.type === "sink" || kind.type === "depot";
  const blueprint = kind.type === "outpost" && kind.blueprint;
  const clockable = !!recipe && !!variant?.overclock;
  let variants: string[] = info?.variants.map((v) => v.name) ?? [];
  if (kind.type === "storage") {
    variants = STORAGES.filter((name) => machines.has(name));
  }
  const byDefault = {
    ppm: info?.showPpm ?? false,
    autoRound: (!blueprint && info?.autoRound) || false,
    machine:
      kind.type === "storage"
        ? STORAGE
        : info?.variants.find((v) => v.default)?.name,
    capacity: info?.capacities.find((c) => c.default)?.name,
  };
  return {
    info,
    recipe,
    variant,
    capacity,
    variants: variants.length > 1 ? variants : [],
    byDefault,
    rated,
    ppm: rated && (node.ppm ?? byDefault.ppm),
    clockable,
    /** Auto round can be set. */
    rounds: clockable || blueprint,
    autoRound:
      (kind.type === "recipe" || blueprint) &&
      (node.autoRound ?? byDefault.autoRound),
    shards: recipe ? (variant?.shards ?? 0) : 0,
  };
}

/** The clock speed the numbers are counted at, in percent. */
const clockOf = (node: PlanNode, context: Context) =>
  (!facts(node, context).autoRound && q.parse(node.clock)) || HUNDRED;

const ratios = ({ variant, capacity }: ReturnType<typeof facts>) =>
  q.mul(q.parse(variant?.ratio) ?? q.ONE, q.parse(capacity?.ratio) ?? q.ONE);

/** What is shown in parts per minute when there is one machine. */
export function rate(
  node: PlanNode,
  context: Context,
  clock: q.Fraction = clockOf(node, context),
): q.Fraction {
  const has = facts(node, context);
  let one = q.mul(ratios(has), q.div(clock, HUNDRED));
  if (node.kind.type !== "recipe") return one;
  const main = has.recipe?.outputs[0] ?? has.recipe?.inputs[0];
  if (!main) return q.ONE;
  one = q.mul(one, q.parse(main.perMinute) ?? q.ONE);
  if (has.recipe!.outputs.length) {
    const shards = q.fraction(BigInt(node.shards ?? 0));
    const boost = q.parse(has.variant?.boost) ?? q.ONE;
    return q.mul(one, q.add(q.ONE, q.mul(shards, boost)));
  }
  const { input, spaceElevator } = context.multipliers ?? {};
  if (has.recipe!.spaceElevatorMultiplier) {
    return q.mul(one, q.parse(spaceElevator) ?? q.ONE);
  }
  if (has.recipe!.ignoreInputMultiplier) return one;
  return q.mul(one, q.parse(input) ?? q.ONE);
}

/** The node with this field, left out at its default; the same one if it was. */
function put<K extends keyof PlanNode>(
  node: PlanNode,
  key: K,
  value: PlanNode[K],
  byDefault: PlanNode[K],
): PlanNode {
  const next = value === byDefault ? undefined : value;
  if (node[key] === next) return node;
  const changed = { ...node, [key]: next };
  if (next === undefined) delete changed[key];
  return changed;
}

/** One setting, as the user changes it. */
export type Change =
  | { title: string }
  | { machine: string }
  | { capacity: string }
  | { ppm: boolean }
  | { limit: string }
  | { clock: string }
  | { shards: number }
  | { autoRound: boolean }
  | { mode: StorageMode };

/** Changes nothing on a node that does not have the setting. */
export function set(
  node: PlanNode,
  context: Context,
  change: Change,
): PlanNode {
  const has = facts(node, context);
  const { byDefault } = has;
  const { kind } = node;
  /** After an edit by hand. */
  const unrounded = (next: PlanNode) =>
    has.autoRound ? put(next, "autoRound", false, byDefault.autoRound) : next;

  if ("title" in change) {
    if (kind.type !== "outpost") return put(node, "title", change.title, "");
    if (kind.title === change.title) return node;
    return { ...node, kind: { ...kind, title: change.title } };
  }
  if ("machine" in change) {
    if (!has.variants.includes(change.machine)) return node;
    return put(node, "machine", change.machine, byDefault.machine);
  }
  if ("capacity" in change) {
    if (!has.info?.capacities.some((c) => c.name === change.capacity)) {
      return node;
    }
    return put(node, "capacity", change.capacity, byDefault.capacity);
  }
  if ("ppm" in change) {
    if (!has.rated || has.ppm === change.ppm) return node;
    const typed = q.parse(node.limit);
    const one = rate(node, context);
    let { limit } = node;
    if (typed && one.n) {
      limit = q.text(change.ppm ? q.mul(typed, one) : q.div(typed, one));
    }
    return put({ ...node, limit }, "ppm", change.ppm, byDefault.ppm);
  }
  if ("limit" in change) {
    if (!hasLimit(kind) || node.limit === change.limit) return node;
    return unrounded({ ...node, limit: change.limit });
  }
  if ("clock" in change) {
    if (!has.clockable) return node;
    const clock = q.parse(change.clock);
    const full = clock && q.same(clock, HUNDRED);
    return unrounded(
      put(node, "clock", full ? undefined : change.clock, undefined),
    );
  }
  if ("shards" in change) {
    if (!has.shards) return node;
    return put(node, "shards", Math.min(change.shards, has.shards), 0);
  }
  if ("autoRound" in change) {
    if (!has.rounds || has.autoRound === change.autoRound) return node;
    let next = node;
    if (change.autoRound) {
      // The limit then counts at 100%: the same parts per minute.
      const typed = q.parse(node.limit);
      if (!has.ppm && node.clock && typed) {
        const clock = clockOf(node, context);
        const limit = q.text(q.div(q.mul(typed, clock), HUNDRED));
        next = { ...next, limit };
      }
      next = put(next, "clock", undefined, undefined);
    }
    return put(next, "autoRound", change.autoRound, byDefault.autoRound);
  }
  if (kind.type !== "storage" || kind.mode === change.mode) return node;
  return { ...node, kind: { ...kind, mode: change.mode } };
}

/**
 * The minus and plus buttons: a clock speed at which there is one whole number
 * of machines more or fewer, with the same parts per minute. `shown` is the
 * calculated value and `rounded` the clock speed auto round gave.
 */
export function stepClock(
  node: PlanNode,
  context: Context,
  shown: string | null | undefined,
  rounded: string | undefined,
  up: boolean,
): PlanNode {
  const has = facts(node, context);
  const value = q.parse(shown);
  const clock = has.autoRound ? q.parse(rounded) : clockOf(node, context);
  if (!has.clockable || !value?.n || !clock?.n) return node;
  const one = has.ppm ? rate(node, context, clock) : q.ONE;
  if (!one.n) return node;
  const count = q.div(value, one);
  const target = up ? q.ceil(count) - 1n : q.floor(count) + 1n;
  if (target < 1n) return node;
  const work = q.mul(count, clock);
  let next = q.div(work, q.fraction(target));
  if (next.n > MAX_CLOCK.n * next.d) next = MAX_CLOCK;
  if (q.same(next, clock)) return node;
  const changed = set(node, context, { clock: q.text(next) });
  // A limit that fixes the number of machines moves along with it.
  const typed = has.ppm ? null : q.parse(node.limit);
  const counted = has.autoRound ? q.div(work, HUNDRED) : count;
  return typed && q.same(typed, counted)
    ? { ...changed, limit: q.text(q.div(work, next)) }
    : changed;
}

/** The plan with `change` on these nodes, the same one if nothing changed. */
export function changeNodes(
  plan: Plan,
  ids: ReadonlySet<string>,
  change: (node: PlanNode) => PlanNode,
): Plan {
  let changed = false;
  const nodes = plan.nodes.map((node) => {
    const next = ids.has(node.id) ? change(node) : node;
    changed ||= next !== node;
    return next;
  });
  return changed ? { ...plan, nodes } : plan;
}

export function setMultiplier(
  plan: Plan,
  key: keyof Multipliers,
  typed: string,
): Plan {
  const value = q.parse(typed);
  const one = !typed.trim() || (value && q.same(value, q.ONE));
  const next = one ? undefined : typed;
  if (plan.multipliers?.[key] === next) return plan;
  const multipliers = { ...plan.multipliers, [key]: next };
  if (next === undefined) delete multipliers[key];
  const changed = { ...plan, multipliers };
  if (!Object.keys(multipliers).length) delete (changed as Plan).multipliers;
  return changed;
}

/** Where the settings keep the defaults of a node, `undefined` for none. */
function defaultsKey(node: PlanNode, context: Context): string | undefined {
  if (node.kind.type === "storage") return STORAGE;
  const { info } = facts(node, context);
  return info && (info.multi ? info.name : OTHER);
}

/**
 * A new node with the defaults of the settings. Only what differs from the game
 * data is written, so that a file does not depend on the reader's settings.
 */
export function withDefaults(
  node: PlanNode,
  context: Context,
  all: Settings["machines"],
): PlanNode {
  const key = defaultsKey(node, context);
  if (key === undefined) return node;
  const own: MachineDefaults = all[key] ?? {};
  let next = node;
  if (own.machine) next = set(next, context, { machine: own.machine });
  if (own.capacity) next = set(next, context, { capacity: own.capacity });
  if (own.mode) next = set(next, context, { mode: own.mode });
  if (own.autoRound != null) {
    next = set(next, context, { autoRound: own.autoRound });
  }
  // The game's own limit is in its own unit, so switching converts it.
  const game = facts(next, context).info?.defaultMax;
  if (hasLimit(next.kind)) next = { ...next, limit: game ?? "" };
  if (own.ppm != null) next = set(next, context, { ppm: own.ppm });
  if (hasLimit(next.kind) && own.limit != null) {
    next = { ...next, limit: own.limit };
  }
  return next;
}

/** Give placed machines of one kind one default, in one step. */
export function applyDefault(
  plan: Plan,
  context: Context,
  key: string,
  change: Change,
  /** The unit of a limit. */
  ppm: boolean,
  scope: SnapScope,
  { level, selected }: View,
): Plan {
  const ids = plan.nodes.filter(
    (n) =>
      defaultsKey(n, context) === key &&
      (scope !== "outpost" || n.parent === level) &&
      (scope !== "selected" || selected.has(n.id)),
  );
  return changeNodes(plan, new Set(ids.map((n) => n.id)), (node) => {
    if (!("limit" in change)) return set(node, context, change);
    // Into the unit of the default, and back with the new limit.
    const unit = facts(node, context).ppm;
    const converted = set(node, context, { ppm });
    const limited = { ...converted, limit: change.limit };
    const next = set(limited, context, { ppm: unit });
    return next.limit === node.limit ? node : { ...node, limit: next.limit };
  });
}

/** The rates of a recipe on the machine that a new node of it gets. */
export function newRates(
  recipe: Recipe,
  context: Context,
  all: Settings["machines"],
): Recipe {
  const node: PlanNode = {
    id: "",
    parent: null,
    x: 0,
    y: 0,
    limit: "",
    kind: { type: "recipe", recipe: recipe.name },
  };
  const ratio = ratios(facts(withDefaults(node, context, all), context));
  if (q.same(ratio, q.ONE)) return recipe;
  const scaled = (rates: Recipe["inputs"]) =>
    rates.map(({ part, perMinute }) => ({
      part,
      perMinute: q.text(q.mul(q.parse(perMinute) ?? ZERO, ratio)),
    }));
  return {
    ...recipe,
    inputs: scaled(recipe.inputs),
    outputs: scaled(recipe.outputs),
  };
}

/** `"#rrggbb"` of a capacity, if it has one. */
export const colorOf = (color: number | null | undefined) =>
  color == null ? undefined : `#${color.toString(16).padStart(6, "0")}`;
