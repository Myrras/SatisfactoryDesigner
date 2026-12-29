/** What hovering a machine tells about it. */

import { CLOCK, formatAmount, isRounded } from "../lib/amount";
import type { NumberFormat } from "../ipc/types";
import type { Key } from "../lib/i18n";
import type { Rate, ToBuild } from "../plan/build";
import { useSettingsStore } from "../state/settingsStore";
import { useSummaryStore } from "../state/summaryStore";

/** The name alone for a node that is no machine or has no number. */
export function machineHover(
  id: string,
  name: string,
  t: (key: Key) => string,
  /** In build mode: what to place takes the place of what is calculated. */
  build?: ToBuild,
  /** Somersloops, in build mode. */
  shards?: number,
): string {
  const exact = (value: string, format?: NumberFormat) =>
    `${formatAmount(value, format)}${isRounded(value, format) ? ` (= ${value})` : ""}`;
  // A blueprint is no machine.
  if (build?.copies) {
    return `${name}\n${build.count}×: ${exact(build.copies)} ${t("needed")}`;
  }
  const machines = useSummaryStore.getState().summary?.nodes[id];
  if (!machines) return name;
  const { numbers } = useSettingsStore.getState().settings;
  const { count, clock, power, inputPoints, outputPoints, cost } = machines;
  const line = (key: Key, text: string) => `${t(key)}: ${text}`;
  const watts = (key: Key, value: string) =>
    line(key, `${formatAmount(value, numbers.powerHover)} MW`);
  const points = (key: Key, value: string) =>
    line(key, formatAmount(value, numbers.sinkPointsHover));
  const costs = cost
    .map((c) => `${formatAmount(c.amount)} ${t(c.part)}`)
    .join(", ");
  if (build) {
    const max = build.most ? `${t("most")} ` : "";
    const rates = (key: Key, all: Rate[]) =>
      all.map(({ part, fluid, amount }) =>
        line(
          key,
          `${max}${exact(amount)} ${t(fluid ? "cubicPerMinute" : "perMinute.short")} ${t(part || "anyPart")}`,
        ),
      );
    return [
      name,
      line("machines", build.count ?? "?"),
      ...(build.clock
        ? [line("clock.percent", exact(build.clock, CLOCK))]
        : []),
      ...(shards ? [line("Somersloop", `${t("each")} ${shards}`)] : []),
      ...rates("eachGives", build.gives),
      ...(build.power
        ? [line("eachGives", `${max}${exact(build.power)} MW`)]
        : []),
      ...rates("eachTakes", build.takes),
      ...(costs ? [line("buildCosts", costs)] : []),
    ].join("\n");
  }
  return [
    name,
    line("machines", formatAmount(count, numbers.machineHover)),
    line("clock.percent", formatAmount(clock, numbers.machineHover)),
    ...(power
      ? [
          watts(
            power.made ? "power.supplied.average" : "power.drawn.average",
            power.average,
          ),
          watts(
            power.made ? "power.supplied.lowest" : "power.drawn.highest",
            power.peak,
          ),
        ]
      : []),
    ...(inputPoints !== "0" || outputPoints !== "0"
      ? [
          points("sinkPoints.taken", inputPoints),
          points("sinkPoints.given", outputPoints),
        ]
      : []),
    ...(costs ? [line("buildCosts", costs)] : []),
  ].join("\n");
}
