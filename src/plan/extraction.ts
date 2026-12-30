/** What it takes to get a resource out of the ground. */

import type { MachineDefaults, Settings } from "../ipc/types";
import * as q from "../lib/fraction";
import { lineFor, type Line } from "./build";
import { facts, rate, withDefaults, type Context } from "./machines";
import type { PlanNode } from "./types";

const HUNDRED = q.fraction(100n);

export interface Extraction {
  /** What its choices are kept under, `null` if there are none. */
  key: string | null;
  machine: string;
  /** The purity of the nodes. */
  capacity?: string;
  /** Whole machines, at 100%. */
  count: string;
  /** Percent, of the last one if that does not have to run at 100%. */
  last?: string;
  /** The belt or pipe for all of it. */
  line: Line | null;
}

/** `null` if nothing digs it up, or there is no amount. */
export function extraction(
  part: string,
  perMinute: string,
  context: Context,
  fluids: ReadonlySet<string>,
  { machines, extraction }: Pick<Settings, "machines" | "extraction">,
): Extraction | null {
  // The first one: from a node, and not from a well if both can be.
  const recipe = [...context.recipes.values()].find(
    (r) => !r.inputs.length && r.outputs[0]?.part === part,
  );
  const amount = q.parse(perMinute);
  if (!recipe || !amount?.n) return null;
  const { machine: key } = recipe;
  const own: MachineDefaults = { ...machines[key], ...extraction[key] };
  const node: PlanNode = {
    id: "",
    parent: null,
    x: 0,
    y: 0,
    limit: "",
    kind: { type: "recipe", recipe: recipe.name },
  };
  const placed = withDefaults(node, context, { [key]: own });
  const { variant, capacity } = facts(placed, context);
  const each = rate(placed, context, HUNDRED);
  const count = q.ceil(q.div(amount, each));
  // As much as all but one do not give.
  const work = q.div(q.mul(amount, HUNDRED), each);
  const last = q.fraction(work.n - (count - 1n) * 100n * work.d, work.d);
  return {
    key: context.machines.get(key)?.multi ? key : null,
    machine: variant?.name ?? key,
    capacity: capacity?.name,
    count: `${count}`,
    last: q.same(last, HUNDRED)
      ? undefined
      : q.text(last.n < last.d ? q.ONE : last),
    line: lineFor(perMinute, fluids.has(part)),
  };
}
