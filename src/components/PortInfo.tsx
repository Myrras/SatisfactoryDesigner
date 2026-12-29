import { useEffect, type CSSProperties } from "react";

import { formatAmount } from "../lib/amount";
import * as q from "../lib/fraction";
import { useT } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { materialColor } from "../lib/materials";
import type { Side } from "../plan/operations";
import { useSettingsStore } from "../state/settingsStore";
import { useDismiss } from "./useDismiss";
import styles from "./PortInfo.module.css";

/** Where the port is, relative to the canvas. */
export interface PortSpot {
  left: number;
  right: number;
  y: number;
  /** The port is on the left of its node. */
  before: boolean;
}

/** How much of its part goes through one port. */
export default function PortInfo({
  iconDir,
  spot,
  focus,
  side,
  part,
  amount,
  total,
  connected,
  reason,
  onClose,
}: {
  iconDir: string;
  spot: PortSpot;
  /** Opened by the keyboard. */
  focus: boolean;
  side: Side;
  part: string;
  /** Of all its connections, `null` if unknown, `undefined` without numbers. */
  amount?: string | null;
  /** Of all ports of an outpost with this part, if there are more. */
  total?: string | null;
  connected: boolean;
  /** Why there is no such number, or what it stands for. */
  reason?: string;
  onClose: (e: Event) => void;
}) {
  const ref = useDismiss<HTMLDivElement>(onClose);
  const t = useT();
  const format = useSettingsStore((s) => s.settings.numbers.port);
  useEffect(() => {
    if (!focus) return;
    const opener = document.activeElement as HTMLElement | null;
    ref.current!.focus();
    return () => opener?.focus();
  }, [ref, focus]);

  const name = t(part || "anyPart");
  /** As a fraction too where the decimal is not exactly it. */
  const exact = (amount: string) => {
    // Fractions here have no sign: compare the sizes.
    const size = (text: string) => q.parse(text.replace(/^-|,/g, ""));
    const rounded = size(formatAmount(amount, format));
    return rounded && q.same(size(amount)!, rounded) ? null : (
      <div>
        = {amount} {t("perMinute.short")}
      </div>
    );
  };
  const figure = (amount: string) => (
    <>
      {formatAmount(amount, format)}
      <small>{t("perMinute.short")}</small>
    </>
  );
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={name}
      tabIndex={-1}
      className={styles.info}
      data-before={spot.before || undefined}
      style={
        {
          "--left": `${spot.left}px`,
          "--right": `${spot.right}px`,
          "--y": `${spot.y}px`,
        } as CSSProperties
      }
    >
      <img
        src={iconSrc(iconDir, part)}
        alt=""
        style={{ borderColor: materialColor(part) }}
      />
      <div>
        <div className={styles.name}>{name}</div>
        {(connected || amount !== undefined) && (
          <>
            <div>{t(side === "in" ? "takesIn" : "putsOut")}</div>
            <div className={styles.amount}>{amount ? figure(amount) : "?"}</div>
            {amount && exact(amount)}
            {!amount && !reason && <div>{t("unknown")}</div>}
          </>
        )}
        {total !== undefined && (
          <div className={styles.total}>
            {t("outpostTotal")}
            <div className={styles.amount}>{total ? figure(total) : "?"}</div>
            {total && exact(total)}
          </div>
        )}
        {!connected && <div className={styles.open}>{t("notConnected")}</div>}
        {reason && <div>{reason}</div>}
      </div>
    </div>
  );
}
