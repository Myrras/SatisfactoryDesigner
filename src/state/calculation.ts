import { planCalculate, planCalculateStop, toIpcError } from "../ipc/commands";
import type { Solver } from "../ipc/types";
import { logErr } from "../lib/log";
import type { CalcResult, Plan } from "../plan/types";
import { usePlanStore } from "./planStore";

/** How long a calculation runs before it shows. */
const SLOW_MS = 500;

/** What the numbers do not depend on. Whatever is new counts until listed here. */
const LAYOUT = new Set([
  "x",
  "y",
  "title",
  "part",
  "waypoints",
  "inputOrder",
  "outputOrder",
  "built",
]);
const essence = (plan: Plan) =>
  JSON.stringify(plan, (key, value: unknown) =>
    LAYOUT.has(key) ? undefined : value,
  );

/** Goes up with every request; only the answer to the last one counts. */
let latest = 0;
/** Set from the first request until an answer that counts. */
let timer: ReturnType<typeof setTimeout> | undefined;

function finish(patch: {
  result?: CalcResult | "unknown" | null;
  failure?: string;
  calculated?: Plan;
}) {
  latest++;
  clearTimeout(timer);
  timer = undefined;
  usePlanStore.setState({ slow: false, failure: null, ...patch });
}

async function calculate(plan: Plan, mode: Solver): Promise<void> {
  const request = ++latest;
  timer ??= setTimeout(() => usePlanStore.setState({ slow: true }), SLOW_MS);
  try {
    const result = await planCalculate(plan, mode);
    if (request === latest) finish({ result, calculated: plan });
  } catch (e) {
    if (request !== latest) return;
    const { kind, message } = toIpcError(e);
    // The backend can get two calls in the wrong order: then the old one
    // cancelled this one.
    if (kind === "cancelled") return calculate(plan, mode);
    logErr("plan_calculate", message);
    finish({ result: "unknown", failure: message });
  }
}

/** Give up on the calculation that is running, if any. */
function cancel(patch: { result?: "unknown" }) {
  if (timer === undefined) return;
  finish(patch);
  planCalculateStop().catch((e: unknown) =>
    logErr("plan_calculate_stop", toIpcError(e).message),
  );
}

/** What the Stop button does: no numbers until the next change. */
export const stopCalculation = () => cancel({ result: "unknown" });

/** Calculate now and after each change that matters. Returns how to stop. */
export function keepCalculated(mode: Solver): () => void {
  if (mode === "none") {
    usePlanStore.setState({ result: null });
    return () => undefined;
  }
  let seen: Plan | undefined;
  let last: string | undefined;
  const check = ({ plan }: { plan: Plan }) => {
    if (plan === seen) return;
    seen = plan;
    const next = essence(plan);
    if (next === last) return;
    last = next;
    void calculate(plan, mode);
  };
  const unsubscribe = usePlanStore.subscribe(check);
  check(usePlanStore.getState());
  return () => {
    unsubscribe();
    cancel({});
  };
}
