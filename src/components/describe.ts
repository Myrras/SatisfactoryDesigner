import type { Key } from "../lib/i18n";
import { STORAGE_MODES } from "../plan/machines";
import { SPECIALS, type Recipes } from "../plan/operations";
import type { Line } from "../plan/build";
import type { PlanNode } from "../plan/types";

/** What a node is called, translated, and its icon. */
export function describe(
  { kind, machine }: PlanNode,
  recipes: Recipes,
  t: (key: Key) => string,
): { name: string; building?: string; icon: string } {
  if (kind.type === "recipe") {
    const recipe = recipes.get(kind.recipe);
    // The variant it is, such as "Miner Mk.1".
    const icon = machine ?? recipe?.machineIcon ?? "";
    return { name: t(kind.recipe), building: t(icon), icon };
  }
  if (kind.type !== "outpost") {
    const { label, icon } = SPECIALS[kind.type];
    const mode =
      kind.type === "storage" &&
      STORAGE_MODES.find(([mode]) => mode === kind.mode);
    return {
      name: t(machine ?? label),
      building: mode ? t(mode[1]) : undefined,
      icon: machine ?? icon,
    };
  }
  const { label, icon } = SPECIALS[kind.blueprint ? "blueprint" : "outpost"];
  return {
    name: kind.title || t(label),
    building: kind.title ? t(label) : undefined,
    icon,
  };
}

/** Such as `2× Mk.5`, with what it is in full for the hover text. */
export function describeLine(
  { count, mark, pipe, most }: Line,
  t: (key: Key) => string,
) {
  const times = count > 1 ? `${count}× ` : "";
  const unit = t(pipe ? "cubicPerMinute" : "perMinute.short");
  return {
    short: `${times}${pipe ? `${t("pipe")} ` : ""}Mk.${mark}`,
    full: `${times}${t(pipe ? "Pipeline" : "Conveyor Belt")} Mk.${mark} (${t("upTo")} ${most}${unit})`,
  };
}
