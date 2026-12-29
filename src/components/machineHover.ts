/** What hovering a machine tells about it. */

import { formatAmount } from "../lib/amount";
import type { Key } from "../lib/i18n";
import { useSettingsStore } from "../state/settingsStore";
import { useSummaryStore } from "../state/summaryStore";

/** The name alone for a node that is no machine or has no number. */
export function machineHover(
  id: string,
  name: string,
  t: (key: Key) => string,
): string {
  const machines = useSummaryStore.getState().summary?.nodes[id];
  if (!machines) return name;
  const { numbers } = useSettingsStore.getState().settings;
  const { count, clock, power, inputPoints, outputPoints, cost } = machines;
  const line = (key: Key, text: string) => `${t(key)}: ${text}`;
  const watts = (key: Key, value: string) =>
    line(key, `${formatAmount(value, numbers.powerHover)} MW`);
  const points = (key: Key, value: string) =>
    line(key, formatAmount(value, numbers.sinkPointsHover));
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
    ...(cost.length
      ? [
          line(
            "buildCosts",
            cost
              .map((c) => `${formatAmount(c.amount)} ${t(c.part)}`)
              .join(", "),
          ),
        ]
      : []),
  ].join("\n");
}
