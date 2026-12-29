import { create } from "zustand";

import type { View } from "../plan/layout";
import { emptyPlan } from "../plan/operations";
import type { CalcResult, Plan } from "../plan/types";

/** The `group` of a drag or arrow key move. */
export const MOVE = "move";
const MAX_STEPS = 100;

/** What sharing does with the changes and the history of this side. */
export interface Shared {
  /** The plan is a friend's, so it never goes into this side's own file. */
  guest: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** The next change is a new undo step. */
  step: () => void;
  /** These undo and redo what was changed here, not what the friend did. */
  undo: () => void;
  redo: () => void;
}

export interface PlanState {
  plan: Plan;
  /**
   * The last calculated numbers. `null` shows none, `"unknown"` a "?" for each:
   * the calculation was stopped or failed.
   */
  result: CalcResult | "unknown" | null;
  /** Why the calculation failed, `null` if it did not. */
  failure: string | null;
  /** The plan that `result` was calculated from. */
  calculated: Plan;
  /** A calculation is running that takes long. */
  slow: boolean;
  /** Build mode: a click checks off what is built, and nothing can be edited. */
  building: boolean;
  /** What the canvas shows, for the settings to act on. */
  view: View;
  /** Set while sharing, and then in charge of the history. */
  shared: Shared | null;
  past: Plan[];
  future: Plan[];
  /** The undo step that is still open, see `update`. */
  group: string | null;
  /**
   * Apply one of the operations from `plan/operations` as an undo step.
   * Changes with the same `group` share one step until `endGroup`.
   */
  update: (change: (plan: Plan) => Plan, group?: string) => void;
  endGroup: () => void;
  undo: () => void;
  redo: () => void;
  /** Open another plan, without history. */
  reset: (plan: Plan) => void;
}

export const usePlanStore = create<PlanState>((set, get) => ({
  plan: emptyPlan,
  result: null,
  failure: null,
  calculated: emptyPlan,
  slow: false,
  building: false,
  view: { level: null, selected: new Set<string>() },
  shared: null,
  past: [],
  future: [],
  group: null,
  update: (change, group) => {
    const { plan: old, past, shared, group: open } = get();
    const plan = change(old);
    if (plan === old) return;
    if (group && group === open) return set({ plan });
    if (shared) {
      shared.step();
      return set({ plan, group: group ?? null });
    }
    const steps = [...past, old].slice(-MAX_STEPS);
    set({ plan, past: steps, future: [], group: group ?? null });
  },
  endGroup: () => set({ group: null }),
  undo: () => {
    const { shared } = get();
    if (shared) return shared.undo();
    set(({ plan, past, future }) => {
      const previous = past[past.length - 1];
      if (!previous) return { group: null };
      return {
        plan: previous,
        past: past.slice(0, -1),
        future: [plan, ...future],
        group: null,
      };
    });
  },
  redo: () => {
    const { shared } = get();
    if (shared) return shared.redo();
    set(({ plan, past, future }) => {
      const [next, ...rest] = future;
      if (!next) return { group: null };
      return { plan: next, past: [...past, plan], future: rest, group: null };
    });
  },
  reset: (plan) => set({ plan, past: [], future: [], group: null }),
}));
