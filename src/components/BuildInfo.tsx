import type { CSSProperties, ReactNode } from "react";

import { CLOCK, formatAmount, formatHonest } from "../lib/amount";
import { useT } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import type { ToBuild } from "../plan/build";
import { useSettingsStore } from "../state/settingsStore";
import AmountText from "./AmountText";
import styles from "./BuildInfo.module.css";

/** From afar the clock speed has to be short to be large. Up as well. */
const GLANCE = { ...CLOCK, decimals: 1 };

/** On a machine in build mode: how many to place, and how to set each of them. */
export default function BuildInfo({
  iconDir,
  build,
  narrow,
  reason,
  entered,
  stored,
}: {
  iconDir: string;
  build: ToBuild;
  /** The machine has ports on one side only. */
  narrow: boolean;
  /** Why there is no number, or what is wrong with it. */
  reason?: string;
  /** The limit that the number contradicts. */
  entered?: string;
  /** For a storage in which something stays: how much. */
  stored?: ReactNode;
}) {
  const t = useT();
  const format = useSettingsStore((s) => s.settings.numbers.machine);
  const { count, clock, takes, gives, power, most, through, copies } = build;

  const unitOf = ({ fluid }: { fluid: boolean }) =>
    t(fluid ? "cubicPerMinute" : "perMinute.short");
  /** What it gives says enough, unless it gives nothing. */
  const rates = gives.length || power ? gives : takes;
  const lines = rates.map((rate) => ({
    part: rate.part,
    text: formatHonest(rate.amount, format),
    unit: unitOf(rate),
  }));
  if (power) {
    lines.push({ part: "", text: formatHonest(power, format), unit: " MW" });
  }
  const each = `${t("each")} `;
  const max = most ? `${t("most")} ` : "";
  // What a storage passes on goes above what stays in it.
  const many = lines.length > 1 || (!!stored && !!through);
  /** In characters of the size of the number. */
  const glanced = Math.max(
    0,
    ...lines.map(
      ({ text, unit }) =>
        text.length + 0.75 * (unit.length + max.length) + (many ? 2 : 0),
    ),
  );
  const widest = glanced + 0.75 * each.length;
  const speed = clock && formatHonest(clock, CLOCK);
  const glance = clock && formatHonest(clock, GLANCE);
  // Below each other if they do not fit beside each other.
  const long =
    many || (!!speed && speed.length + 1 + widest > (narrow ? 10.5 : 13));
  const passed = through?.amount ? formatHonest(through.amount, format) : "?";
  const chars = (n: number) => ({ "--chars": n }) as CSSProperties;

  return (
    <>
      {count !== undefined && (
        <div
          className={styles.count}
          style={chars((count ? formatAmount(count).length : 0) + 1)}
          data-long={long || undefined}
          data-many={many || undefined}
          data-mismatch={entered !== undefined || undefined}
          title={reason ?? (count === null ? t("unknown") : undefined)}
        >
          {count === null ? "?" : `${formatAmount(count)}×`}
        </div>
      )}
      {entered !== undefined && (
        <div
          className={styles.entered}
          style={chars(entered.length + 2)}
          title={reason}
        >
          ≠ {entered}
          {build.rated && <small>{unitOf(build.rated)}</small>}
        </div>
      )}
      <div
        className={styles.each}
        data-long={long || undefined}
        data-many={many || undefined}
      >
        {speed && (
          <span
            className={styles.clock}
            data-changed={clock !== "100" || undefined}
            style={chars(glance!.length + 1)}
          >
            <span className={styles.near}>{speed}%</span>
            <span className={styles.far} aria-hidden>
              {glance}%
            </span>
          </span>
        )}
        {lines.length > 0 && (
          <div
            className={styles.rates}
            style={{ ...chars(widest), "--glanced": glanced } as CSSProperties}
          >
            {lines.map(({ part, text, unit }, i) => (
              <div key={i}>
                <small className={styles.near}>{each}</small>
                {max && <small>{max}</small>}
                {many && part && (
                  <img src={iconSrc(iconDir, part)} alt={t(part)} />
                )}
                {text}
                <small>{unit}</small>
              </div>
            ))}
          </div>
        )}
        {through !== undefined && (
          <div
            className={styles.through}
            style={chars(passed.length + 0.75 * unitOf(through).length)}
          >
            <AmountText
              amount={through.amount}
              place="machine"
              reason={reason}
              honest
            />
            <small>{unitOf(through)}</small>
          </div>
        )}
        {stored}
        {copies && (
          <div className={styles.rates} style={chars(copies.length + 5)}>
            {formatHonest(copies, format)} <small>{t("needed")}</small>
          </div>
        )}
      </div>
    </>
  );
}
