import { useT } from "../lib/i18n";
import { usePlanStore } from "../state/planStore";

/** Why every number is a "?", if that is so. */
export function useNoNumbers(): string | undefined {
  const t = useT();
  const unknown = usePlanStore((s) => s.result === "unknown");
  const failure = usePlanStore((s) => s.failure);
  if (!unknown) return;
  return failure
    ? `${t("calculationFailed")} (${failure})`
    : t("calculationStopped");
}
