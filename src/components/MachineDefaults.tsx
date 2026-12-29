import { useState, type ReactNode } from "react";

import type { MachineDefaults as Defaults } from "../ipc/types";
import * as q from "../lib/fraction";
import { useT, type Key } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import type { SnapScope } from "../plan/layout";
import {
  applyDefault,
  DEPOT,
  facts,
  OTHER,
  set,
  setMultiplier,
  SINK,
  STORAGE,
  STORAGE_MODES,
  withDefaults,
  type Change,
} from "../plan/machines";
import { isValidLimit } from "../plan/operations";
import type {
  Multipliers,
  NodeKind,
  PlanNode,
  StorageMode,
} from "../plan/types";
import { usePlanStore } from "../state/planStore";
import { useRecipeStore } from "../state/recipeStore";
import { useSettingsStore } from "../state/settingsStore";
import DraftInput from "./DraftInput";
import styles from "./Settings.module.css";

const MULTIPLIERS: [keyof Multipliers, Key][] = [
  ["input", "cost.recipes"],
  ["power", "cost.power"],
  ["spaceElevator", "cost.elevator"],
];

const positive = (text: string) => !text.trim() || !!q.parse(text)?.n;

/** What new machines start with, and the game settings of this factory. */
export default function MachineDefaults({
  scopes,
}: {
  /** What Apply can work on, and its text. */
  scopes: [SnapScope, Key][];
}) {
  const t = useT();
  const list = useRecipeStore((s) => s.list);
  const { settings, change } = useSettingsStore();
  const { plan, update } = usePlanStore();
  const [scope, setScope] = useState<SnapScope>("everything");
  if (!list) return null;
  const context = {
    recipes: new Map(list.recipes.map((r) => [r.name, r])),
    machines: new Map(list.machines.map((m) => [m.name, m])),
    multipliers: plan.multipliers,
  };

  /** A machine of this kind, where all of them have the same rates. */
  const sample = (key: string): PlanNode | undefined => {
    const recipe = list.recipes.find((r) => r.machine === key);
    let kind: NodeKind | undefined;
    if (key === SINK) kind = { type: "sink" };
    else if (key === DEPOT) kind = { type: "depot" };
    else if (key === STORAGE) kind = { type: "storage", mode: "partiallyFull" };
    else if (recipe) kind = { type: "recipe", recipe: recipe.name };
    return kind && { id: "", parent: null, x: 0, y: 0, limit: "", kind };
  };

  const group = (key: string) => {
    const info = context.machines.get(key);
    const own: Defaults = settings.machines[key] ?? {};
    const node = sample(key);
    const fresh = node && withDefaults(node, context, settings.machines);
    const has = fresh && facts(fresh, context);
    const name = key === OTHER ? t("otherMachines") : t(key);
    const ppm = own.ppm ?? info?.showPpm ?? false;
    const limit = own.limit ?? fresh?.limit ?? "";
    const autoRound = own.autoRound ?? info?.autoRound ?? false;
    const machine =
      own.machine ?? info?.variants.find((v) => v.default)?.name ?? key;
    const capacity =
      own.capacity ?? info?.capacities.find((c) => c.default)?.name ?? "";
    const mode = own.mode ?? "partiallyFull";
    const counted = key === OTHER || !!has?.rated;
    const variants = has?.variants ?? [];

    const save = (patch: Defaults) =>
      change({
        machines: { ...settings.machines, [key]: { ...own, ...patch } },
      });
    const row = (label: Key, control: ReactNode, apply: Change) => (
      <div className={styles.row}>
        <label>
          <span>{t(label)}</span>
          {control}
        </label>
        <button
          type="button"
          aria-label={`${t("apply")}: ${name}, ${t(label)}`}
          onClick={() => {
            const { view } = usePlanStore.getState();
            update((p) =>
              applyDefault(
                p,
                { ...context, multipliers: p.multipliers },
                key,
                apply,
                ppm,
                scope,
                view,
              ),
            );
          }}
        >
          {t("apply")}
        </button>
      </div>
    );
    const check = (value: boolean, pick: (on: boolean) => void) => (
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => pick(e.target.checked)}
      />
    );
    const choose = (
      value: string,
      names: string[],
      pick: (name: string) => void,
    ) => (
      <select value={value} onChange={(e) => pick(e.target.value)}>
        {names.map((option) => (
          <option key={option} value={option}>
            {t(option)}
          </option>
        ))}
      </select>
    );

    return (
      <fieldset key={key} aria-label={name} className={styles.grid}>
        <h3>
          {key !== OTHER && <img src={iconSrc(list.iconDir, machine)} alt="" />}
          {name}
        </h3>
        {counted &&
          row(
            "perMinute",
            check(ppm, (on) =>
              // The limit of one's own keeps its parts per minute.
              save(
                own.limit && fresh
                  ? {
                      ppm: on,
                      limit: set({ ...fresh, limit: own.limit }, context, {
                        ppm: on,
                      }).limit,
                    }
                  : { ppm: on },
              ),
            ),
            { ppm },
          )}
        {counted &&
          row(
            "initialLimit",
            <DraftInput
              value={limit}
              valid={isValidLimit}
              onValue={(limit) => save({ limit })}
            />,
            { limit },
          )}
        {(key === OTHER || info?.variants.some((v) => v.overclock)) &&
          row(
            "wholeMachines",
            check(autoRound, (autoRound) => save({ autoRound })),
            { autoRound },
          )}
        {variants.length > 0 &&
          row(
            "variant",
            choose(machine, variants, (machine) => save({ machine })),
            { machine },
          )}
        {!!info?.capacities.length &&
          row(
            "capacity",
            choose(
              capacity,
              info.capacities.map((c) => c.name),
              (capacity) => save({ capacity }),
            ),
            { capacity },
          )}
        {key === STORAGE &&
          row(
            "storage.fillLevel",
            <select
              value={mode}
              onChange={(e) => save({ mode: e.target.value as StorageMode })}
            >
              {STORAGE_MODES.map(([option, label]) => (
                <option key={option} value={option}>
                  {t(label)}
                </option>
              ))}
            </select>,
            { mode },
          )}
      </fieldset>
    );
  };

  return (
    <section aria-labelledby="settings-machines">
      <h2 id="settings-machines">{t("defaults.title")}</h2>
      <fieldset aria-label={t("thisFactory")} className={styles.grid}>
        <h3>{t("thisFactory")}</h3>
        {MULTIPLIERS.map(([key, label]) => (
          <div key={key} className={styles.row}>
            <label>
              <span>{t(label)}</span>
              <DraftInput
                value={plan.multipliers?.[key] ?? "1"}
                valid={positive}
                onValue={(text) =>
                  update(
                    (p) => setMultiplier(p, key, text),
                    `multiplier:${key}`,
                  )
                }
              />
            </label>
          </div>
        ))}
      </fieldset>
      <div className={styles.field}>
        <label htmlFor="machine-scope">{t("applyTo")}</label>
        <select
          id="machine-scope"
          value={scope}
          onChange={(e) => setScope(e.target.value as SnapScope)}
        >
          {scopes.map(([option, text]) => (
            <option key={option} value={option}>
              {t(text)}
            </option>
          ))}
        </select>
      </div>
      {[
        ...list.machines.filter((m) => m.multi).map((m) => m.name),
        OTHER,
        STORAGE,
      ].map(group)}
    </section>
  );
}
