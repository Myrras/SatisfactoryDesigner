/** What to design a factory for, and the designs that came out. */

import { create } from "zustand";

import {
  optimise,
  optimiseCatalogue,
  optimiseStop,
  toIpcError,
  unlockedImport,
} from "../ipc/commands";
import type {
  Catalogue,
  Design,
  Entry,
  IpcError,
  OptimiseRequest,
  Outcome,
} from "../ipc/types";
import { logErr } from "../lib/log";
import { planText } from "../plan/clipboard";
import { parseClock } from "../plan/machines";
import { isValidLimit } from "../plan/operations";
import { usePlanStore } from "./planStore";
import { useRecipeStore } from "./recipeStore";
import { useSettingsStore } from "./settingsStore";

/** There is no end to it, so it is there unless it gets a limit. */
export const ENDLESS = "Water";

export interface Form {
  /** What is entered: how much to make, or how much there is to make it from. */
  by: "rates" | "available";
  products: Entry[];
  /** Per resource as typed, `""` for none. */
  available: Record<string, string>;
  elsewhere: Entry[];
  avoid: string[];
  /** Use every alternate recipe, unlocked or not. */
  all: boolean;
  maxTier: number | null;
  clock: string;
  round: "off" | "down" | "up";
  decimals: number;
  blueprint: boolean;
}

export const EMPTY: Form = {
  by: "rates",
  products: [],
  available: {},
  elsewhere: [],
  avoid: [],
  all: false,
  maxTier: null,
  clock: "100",
  round: "off",
  decimals: 2,
  blueprint: false,
};

/** Also more than zero, as far as can be told without calculating. */
export const isPositive = (text: string) =>
  isValidLimit(text) && /[1-9]/.test(text.split("/")[0]);

/** The game goes no lower than 1%. */
export const isValidClock = (text: string) => {
  const clock = parseClock(text);
  return !!clock && clock.n >= clock.d;
};

export const isReady = (form: Form) =>
  form.products.length > 0 &&
  form.products.every((p) => isPositive(p.perMinute)) &&
  form.elsewhere.every((p) => isValidLimit(p.perMinute)) &&
  (form.by === "rates" || Object.values(form.available).every(isValidLimit)) &&
  isValidClock(form.clock);

export function toRequest(
  form: Form,
  raw: string[],
  unlocked: string[],
): OptimiseRequest {
  const available = raw
    .map((part) => ({ part, perMinute: form.available[part]?.trim() ?? "" }))
    .filter(({ part, perMinute }) => perMinute || part === ENDLESS);
  return {
    products: form.products,
    available: form.by === "available" ? available : null,
    elsewhere: form.elsewhere,
    avoid: form.avoid,
    alternates: form.all ? null : unlocked,
    maxTier: form.maxTier,
    clock: form.clock,
    round:
      form.round === "off"
        ? null
        : { decimals: form.decimals, up: form.round === "up" },
    blueprint: form.blueprint,
    multipliers: usePlanStore.getState().plan.multipliers,
  };
}

interface OptimiserState {
  open: boolean;
  catalogue: Catalogue | null;
  form: Form;
  running: boolean;
  /** A save is being chosen or read. */
  importing: boolean;
  outcome: Outcome | null;
  /** Why the last import or calculation failed. */
  error: IpcError | null;
  /** A design that the canvas still has to put down, as copied machines. */
  placing: string | null;
  show: (open: boolean) => void;
  /** What came out before no longer fits, so it goes. */
  change: (patch: Partial<Form>) => void;
  /** Set which alternate recipes are unlocked. */
  unlock: (alternates: string[]) => void;
  importSave: () => Promise<void>;
  run: () => Promise<void>;
  stop: () => void;
  place: (design: Design) => void;
}

export const useOptimiserStore = create<OptimiserState>((set, get) => {
  /** The calculation that is still wanted. */
  let turn = 0;

  const fail = (what: string, e: unknown) => {
    const error = toIpcError(e);
    logErr(what, error.message);
    set({ error });
  };

  return {
    open: false,
    catalogue: null,
    form: EMPTY,
    running: false,
    importing: false,
    outcome: null,
    error: null,
    placing: null,

    show: (open) => {
      set({ open });
      if (!open) return get().stop();
      if (get().catalogue) return;
      const { list } = useRecipeStore.getState();
      optimiseCatalogue().then(
        (catalogue) => {
          // Else it is of the data before, and asked for again below.
          if (list === useRecipeStore.getState().list) set({ catalogue });
        },
        (e: unknown) => fail("optimise_catalogue", e),
      );
    },

    change: (patch) => {
      get().stop();
      set({ form: { ...get().form, ...patch }, outcome: null, error: null });
    },

    unlock: (alternates) => {
      useSettingsStore.getState().change({ alternates });
      get().change({});
    },

    importSave: async () => {
      if (get().importing) return;
      set({ importing: true, error: null });
      try {
        const alternates = await unlockedImport();
        if (alternates) get().unlock(alternates);
      } catch (e) {
        fail("unlocked_import", e);
      }
      set({ importing: false });
    },

    run: async () => {
      const { form, catalogue } = get();
      if (!catalogue || !isReady(form)) return;
      const mine = ++turn;
      const { alternates } = useSettingsStore.getState().settings;
      set({ running: true, outcome: null, error: null });
      try {
        const request = toRequest(form, catalogue.raw, alternates);
        const outcome = await optimise(request);
        if (mine === turn) set({ outcome });
      } catch (e) {
        if (mine === turn) fail("optimise", e);
      }
      if (mine === turn) set({ running: false });
    },

    stop: () => {
      if (!get().running) return;
      turn++;
      set({ running: false });
      optimiseStop().catch((e: unknown) =>
        logErr("optimise_stop", toIpcError(e).message),
      );
    },

    place: ({ plan }) => {
      get().show(false);
      set({ placing: planText(plan) });
    },
  };
});

// They are part of what a design was calculated with. A friend can change them too.
const multipliers = ({ plan }: ReturnType<typeof usePlanStore.getState>) =>
  JSON.stringify(plan.multipliers);
usePlanStore.subscribe((now, before) => {
  if (now.plan.multipliers === before.plan.multipliers) return;
  if (multipliers(now) !== multipliers(before))
    useOptimiserStore.getState().change({});
});

// So are the game data. The new ones may not know a part that was chosen.
useRecipeStore.subscribe(({ list }, before) => {
  if (!list || list === before.list) return;
  const sides = list.recipes.flatMap((r) => [...r.inputs, ...r.outputs]);
  const parts = new Set(sides.map((p) => p.part));
  const { open, form, change, show } = useOptimiserStore.getState();
  const known = (entries: Entry[]) => entries.filter((e) => parts.has(e.part));
  change({
    products: known(form.products),
    elsewhere: known(form.elsewhere),
    avoid: form.avoid.filter((part) => parts.has(part)),
  });
  useOptimiserStore.setState({ catalogue: null });
  if (open) show(true);
});
