import type { Place } from "../ipc/types";
import { formatAmount } from "../lib/amount";
import { useT } from "../lib/i18n";
import { useSettingsStore } from "../state/settingsStore";

/** A calculated amount with its hover text; `null` shows "?". */
export default function AmountText({
  amount,
  place,
  reason,
}: {
  amount: string | null;
  place: Place;
  /** Why it is missing, or not what was asked for. */
  reason?: string;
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
      {amount === null ? "?" : formatAmount(amount, format)}
    </span>
  );
}
