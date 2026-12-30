import { useT, type Key } from "../lib/i18n";
import { fuelOf } from "../lib/power";
import { useOptimiserStore } from "../state/optimiserStore";

/** What a part, or power as a product, is called in the optimiser. */
export function usePart() {
  const t = useT();
  const generators = useOptimiserStore((s) => s.catalogue?.power);
  const name = (part: string) => {
    const fuel = fuelOf(part);
    if (fuel === null) return t(part);
    if (!fuel) return t("optimiser.power.any");
    return t("optimiser.power.from").replace("{fuel}", () => t(fuel));
  };
  return {
    name,
    /** The name of its picture. */
    icon: (part: string) =>
      fuelOf(part) === null
        ? part
        : (generators?.[part] ?? "Fuel-Powered Generator"),
    /** With the amount, already as text. */
    of: (part: string, amount: string) =>
      fuelOf(part) === null
        ? `${amount} ${name(part)} ${t("perMinute.short")}`
        : `${amount} MW ${name(part)}`,
  };
}

/** The text with what is between its braces filled in. */
export const fill = (
  t: (key: Key) => string,
  key: Key,
  values: Record<string, string>,
) => t(key).replace(/\{(\w+)\}/g, (all, name: string) => values[name] ?? all);
