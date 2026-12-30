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
  Fix,
  Form,
  IpcError,
  OptimiseRequest,
  Outcome,
  Product,
  RecipeList,
} from "../ipc/types";
import { fraction, floor } from "../lib/fraction";
import { logErr } from "../lib/log";
import { fuelOf } from "../lib/power";
import { planText } from "../plan/clipboard";
import { parseClock } from "../plan/machines";
import { isValidLimit } from "../plan/operations";
import { usePlanStore } from "./planStore";
import { useRecipeStore } from "./recipeStore";
import { useSettingsStore } from "./settingsStore";

/** There is no end to it, so it is there unless it gets a limit. */
export const ENDLESS = "Water";

/** How long to wait for more input before designing. */
export const PAUSE = 1000;

export const EMPTY: Form = {
  by: "rates",
  products: [],
  available: {},
  others: false,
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

/** The same share for each, exactly: `33 1/3` for one of three. */
export function evenly(parts: Omit<Product, "share">[]): Product[] {
  const each = fraction(100n, BigInt(parts.length || 1));
  const rest = each.n % each.d;
  const share = `${floor(each)}${rest ? ` ${rest}/${each.d}` : ""}`;
  return parts.map((product) => ({ ...product, share }));
}

/** Without the parts that these game data do not have. */
function fitting(form: Form, { recipes }: RecipeList): Form {
  const sides = recipes.flatMap((r) => [...r.inputs, ...r.outputs]);
  const parts = new Set(sides.map((p) => p.part));
  const products = form.products.filter(({ part }) => {
    const fuel = fuelOf(part);
    return fuel === "" || parts.has(fuel ?? part);
  });
  return {
    ...form,
    products:
      products.length < form.products.length ? evenly(products) : products,
    elsewhere: form.elsewhere.filter((e) => parts.has(e.part)),
    avoid: form.avoid.filter((part) => parts.has(part)),
  };
}

/** What is avoided is not on the list, so it does not count. */
const entered = ({ available, avoid }: Form) =>
  Object.entries(available)
    .filter(([part]) => !avoid.includes(part))
    .map(([, perMinute]) => perMinute);

export const isReady = (form: Form) =>
  form.products.length > 0 &&
  form.products.every((p) =>
    isPositive(form.by === "rates" ? p.perMinute : p.share),
  ) &&
  form.elsewhere.every((p) => isValidLimit(p.perMinute)) &&
  (form.by === "rates" || entered(form).every(isValidLimit)) &&
  isValidClock(form.clock);

export function toRequest(
  form: Form,
  raw: string[],
  unlocked: string[],
): OptimiseRequest {
  const rates = form.by === "rates";
  const available = raw
    .map((part) => {
      const typed = form.available[part]?.trim() ?? "";
      // Nobody sees what is wrong with one that is avoided.
      return { part, perMinute: isValidLimit(typed) ? typed : "" };
    })
    .filter(({ part, perMinute }) => perMinute || part === ENDLESS);
  return {
    products: form.products.map(({ part, perMinute, share }) => ({
      part,
      perMinute: rates ? perMinute : share,
    })),
    available: rates ? null : available,
    others: !rates && form.others,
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
  /** It started by itself. */
  auto: boolean;
  /** A save is being chosen or read. */
  importing: boolean;
  outcome: Outcome | null;
  /** The form changed after `outcome`. */
  stale: boolean;
  /** Why the last import or calculation failed. */
  error: IpcError | null;
  /** A design that the canvas still has to put down, as copied machines. */
  placing: { text: string; flows: Design["flows"] } | null;
  show: (open: boolean) => void;
  /** What came out before no longer fits. */
  change: (patch: Partial<Form>) => void;
  /** Set which alternate recipes are unlocked. */
  unlock: (alternates: string[]) => void;
  importSave: () => Promise<void>;
  run: (auto?: boolean) => Promise<void>;
  /** Whether to start by itself after a change. */
  setAuto: (on: boolean) => void;
  /** Keep the form under a name, instead of what was there. */
  keep: (name: string) => void;
  /** Fill in the form that was kept. */
  load: (name: string) => void;
  forget: (name: string) => void;
  /** Do what helps, and design again. */
  apply: (fix: Fix) => void;
  stop: () => void;
  place: (design: Design) => void;
}

export const useOptimiserStore = create<OptimiserState>((set, get) => {
  /** The calculation that is still wanted. */
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Designs by itself, once the form is left alone for a while. */
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const { open, form, outcome, stale, run } = get();
      const { autoDesign } = useSettingsStore.getState().settings;
      // With no resource entered yet, there is more to come.
      const complete = form.by === "rates" || entered(form).some(isPositive);
      if (open && autoDesign && complete && (stale || !outcome)) void run(true);
    }, PAUSE);
  };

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
    auto: false,
    importing: false,
    outcome: null,
    stale: false,
    error: null,
    placing: null,

    show: (open) => {
      set({ open });
      if (!open) return get().stop();
      later();
      if (get().catalogue) return;
      const { list } = useRecipeStore.getState();
      optimiseCatalogue().then(
        (catalogue) => {
          // Else it is of the data before, and asked for again below.
          if (list !== useRecipeStore.getState().list) return;
          set({ catalogue });
          later();
        },
        (e: unknown) => fail("optimise_catalogue", e),
      );
    },

    change: (patch) => {
      get().stop();
      set({ form: { ...get().form, ...patch }, stale: true, error: null });
      later();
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

    setAuto: (autoDesign) => {
      useSettingsStore.getState().change({ autoDesign });
      later();
    },

    keep: (name) => {
      const { settings, change } = useSettingsStore.getState();
      const others = settings.setups.filter((s) => s.name !== name);
      const setups = [...others, { name, form: get().form }];
      setups.sort((a, b) => a.name.localeCompare(b.name));
      change({ setups });
    },

    load: (name) => {
      const { setups } = useSettingsStore.getState().settings;
      const setup = setups.find((s) => s.name === name);
      const { list } = useRecipeStore.getState();
      if (setup && list) get().change(fitting(setup.form, list));
    },

    forget: (name) => {
      const { settings, change } = useSettingsStore.getState();
      change({ setups: settings.setups.filter((s) => s.name !== name) });
    },

    apply: ({ changes }) => {
      const { form, unlock, change, run } = get();
      const { alternates } = useSettingsStore.getState().settings;
      const names = (type: Fix["changes"][number]["type"]) =>
        changes.filter((c) => c.type === type).map((c) => String(c.name));
      const entries = (type: "supply" | "resource") =>
        changes
          .filter((c) => c.type === type)
          .map((c) => ({ part: String(c.name), perMinute: c.perMinute ?? "" }));
      const supplies = entries("supply");
      const resources = entries("resource").map((e) => [e.part, e.perMinute]);
      const tier = changes.find((c) => c.type === "tier");
      const recipes = names("alternate");
      if (recipes.length) unlock([...alternates, ...recipes]);
      // What is no longer avoided is on the list again, with what was typed there.
      const typed = Object.entries(form.available).filter(([, perMinute]) =>
        isValidLimit(perMinute),
      );
      change({
        available: Object.fromEntries([...typed, ...resources]),
        elsewhere: [
          ...form.elsewhere.filter(
            (e) => !supplies.some((s) => s.part === e.part),
          ),
          ...supplies,
        ],
        avoid: form.avoid.filter((part) => !names("avoided").includes(part)),
        maxTier: tier ? Number(tier.name) : form.maxTier,
      });
      void run();
    },

    run: async (auto = false) => {
      clearTimeout(timer);
      const { form, catalogue } = get();
      if (!catalogue || !isReady(form)) return;
      const mine = ++turn;
      const { alternates } = useSettingsStore.getState().settings;
      set({ running: true, auto, stale: true, error: null });
      try {
        const request = toRequest(form, catalogue.raw, alternates);
        const outcome = await optimise(request);
        if (mine === turn) set({ outcome, stale: false });
      } catch (e) {
        if (mine === turn) {
          set({ outcome: null });
          fail("optimise", e);
        }
      }
      if (mine === turn) set({ running: false });
    },

    stop: () => {
      clearTimeout(timer);
      if (!get().running) return;
      turn++;
      set({ running: false });
      optimiseStop().catch((e: unknown) =>
        logErr("optimise_stop", toIpcError(e).message),
      );
    },

    place: ({ plan, flows }) => {
      get().show(false);
      set({ placing: { text: planText(plan), flows } });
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
  const { open, form, change, show } = useOptimiserStore.getState();
  change(fitting(form, list));
  useOptimiserStore.setState({ catalogue: null, outcome: null });
  if (open) show(true);
});
