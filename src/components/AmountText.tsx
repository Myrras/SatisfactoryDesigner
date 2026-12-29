import type { Place } from "../ipc/types";
import { formatAmount, formatHonest } from "../lib/amount";
import { useT } from "../lib/i18n";
import { useSettingsStore } from "../state/settingsStore";

/** A calculated amount with its hover text; `null` shows "?". */
export default function AmountText({
  amount,
  place,
  reason,
  honest,
}: {
  amount: string | null;
  place: Place;
  /** Why it is missing, or not what was asked for. */
  reason?: string;
  /** Say so if it is rounded. */
  honest?: boolean;
}) {
  const t = useT();
  const format = useSettingsStore((s) => s.settings.numbers[place]);
  const hover = useSettingsStore((s) => s.settings.numbers[`${place}Hover`]);
  const highlight = useSettingsStore((s) => s.settings.highlightInvalid);
  // On the canvas only: a negative total, such as net power, is no mistake.
  const invalid =
    highlight &&
    (place === "machine" || place === "connection" || place === "port") &&
    !!amount?.startsWith("-");
  return (
    <span
      data-invalid={invalid || undefined}
      title={
        amount === null
          ? (reason ?? t("unknown"))
          : [formatAmount(amount, hover), reason].filter(Boolean).join("\n")
      }
    >
      {amount === null
        ? "?"
        : (honest ? formatHonest : formatAmount)(amount, format)}
    </span>
  );
}
