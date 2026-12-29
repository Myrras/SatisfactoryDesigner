import { useState, type ReactNode } from "react";

import type {
  PartTotals,
  Place,
  PowerTotals,
  Summary,
  SummaryScope,
} from "../ipc/types";
import { approximate } from "../lib/amount";
import { useT, type Key } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { useSettingsStore } from "../state/settingsStore";
import { useSummaryStore } from "../state/summaryStore";
import AmountText from "./AmountText";
import styles from "./SummaryPanel.module.css";

const SCOPES: [SummaryScope, Key][] = [
  ["everything", "scope.everything"],
  ["outpost", "scope.outpost"],
  ["outpostBelow", "scope.outpostBelow"],
  ["selected", "scope.selected"],
  ["selectedBelow", "scope.selectedBelow"],
];

type Flow = Exclude<keyof PartTotals, "part" | "tier" | "points" | "nodes">;

/** What comes in, then what goes out: heading and hover text. */
const FLOWS: [Flow, Key, Key?][] = [
  ["mined", "parts.extracted"],
  ["produced", "parts.produced"],
  ["incoming", "parts.supplied", "parts.supplied.hover"],
  ["unmade", "parts.missing", "parts.missing.hover"],
  ["fromStorage", "storage.from", "storage.gives"],
  ["consumed", "parts.consumed"],
  ["outgoing", "parts.delivered", "parts.delivered.hover"],
  ["unused", "parts.left", "parts.left.hover"],
  ["sunk", "parts.sunk", "parts.sunk.hover"],
  ["intoStorage", "storage.into", "storage.fills"],
];

const POWER: [keyof PowerTotals, Key][] = [
  ["usedAverage", "power.totalDrawn.average"],
  ["usedMax", "power.totalDrawn.highest"],
  ["madeAverage", "power.unboosted.average"],
  ["madeMin", "power.unboosted.lowest"],
  ["boost", "power.boost"],
  ["boostedAverage", "power.boosted.average"],
  ["boostedMin", "power.boosted.lowest"],
  ["netAverage", "power.left.average"],
  ["netMin", "power.left.lowest"],
];

function Part({ iconDir, part }: { iconDir: string; part: string }) {
  const t = useT();
  return (
    <>
      <img src={iconSrc(iconDir, part)} alt="" />
      {t(part)}
    </>
  );
}

const amount = (value: string, place: Place = "summary") => (
  <AmountText amount={value} place={place} />
);

function Parts({ iconDir, parts }: { iconDir: string; parts: PartTotals[] }) {
  const t = useT();
  const part = useSummaryStore((s) => s.part);
  const highlight = useSummaryStore((s) => s.highlight);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<{ by: "part" | "tier" | Flow; up: boolean }>(
    {
      by: "part",
      up: true,
    },
  );

  // Only the columns that have something in them.
  const flows = FLOWS.filter(([flow]) => parts.some((p) => p[flow] !== "0"));
  const wanted = search.trim().toLowerCase();
  const byName = (a: PartTotals, b: PartTotals) =>
    t(a.part).localeCompare(t(b.part));
  const { by, up } = sort;
  const rows = parts
    .filter((p) => t(p.part).toLowerCase().includes(wanted))
    .sort((a, b) => {
      let order = 0;
      if (by === "tier") {
        order = a.tier.localeCompare(b.tier, "en", { numeric: true });
      } else if (by !== "part") {
        order = approximate(a[by]) - approximate(b[by]);
      }
      return (up ? 1 : -1) * (order || byName(a, b));
    });

  const heading = (key: typeof by, text: Key, help?: Key) => (
    <th
      key={key}
      scope="col"
      aria-sort={by === key ? (up ? "ascending" : "descending") : undefined}
    >
      <button
        type="button"
        className="ghost"
        title={help && t(help)}
        // Numbers start with the most.
        onClick={() =>
          setSort({
            by: key,
            up: by === key ? !up : key === "part" || key === "tier",
          })
        }
      >
        {t(text)}
        {by === key && <span aria-hidden>{up ? "▲" : "▼"}</span>}
      </button>
    </th>
  );

  return (
    <>
      <input
        type="search"
        aria-label={t("searchParts")}
        placeholder={t("searchParts")}
        value={search}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className={styles.scroll}>
        <table className={styles.parts}>
          <thead>
            <tr>
              {heading("part", "part")}
              {heading("tier", "tier")}
              {flows.map(([flow, text, help]) => heading(flow, text, help))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.part}>
                <th scope="row">
                  <button
                    type="button"
                    className="ghost"
                    aria-pressed={part === row.part}
                    onClick={() => highlight(row.part)}
                  >
                    <Part iconDir={iconDir} part={row.part} />
                  </button>
                </th>
                <td>{row.tier}</td>
                {flows.map(([flow]) => (
                  <td key={flow}>{row[flow] !== "0" && amount(row[flow])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Totals({ iconDir, summary }: { iconDir: string; summary: Summary }) {
  const t = useT();
  const { parts, power, points, machines, costs, unknown } = summary;
  const section = (title: Key, content: ReactNode) => (
    <details open className={styles.section}>
      <summary>{t(title)}</summary>
      {content}
    </details>
  );
  const table = (headings: Key[], rows: ReactNode) => (
    <table className={styles.table}>
      <thead>
        <tr>
          {headings.map((key) => (
            <th key={key} scope="col">
              {t(key)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{rows}</tbody>
    </table>
  );

  return (
    <>
      {unknown > 0 && (
        <p className={styles.note}>
          {t("leftOut")}: {unknown}
        </p>
      )}
      {section("parts", <Parts iconDir={iconDir} parts={parts} />)}
      {section(
        "power",
        <table className={styles.table}>
          <tbody>
            {POWER.map(([key, text]) => (
              <tr key={key}>
                <th scope="row">{t(text)}</th>
                <td>
                  {amount(power[key], "power")}
                  {key === "boost" ? " %" : " MW"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>,
      )}
      {section(
        "sinkPoints",
        table(
          ["part", "sinkPoints.perMinute"],
          <>
            {parts
              .filter((p) => p.points !== "0")
              .map((p) => (
                <tr key={p.part}>
                  <th scope="row">
                    <Part iconDir={iconDir} part={p.part} />
                  </th>
                  <td>{amount(p.points, "sinkPoints")}</td>
                </tr>
              ))}
            <tr className={styles.total}>
              <th scope="row">{t("sinkPoints.total")}</th>
              <td>{amount(points, "sinkPoints")}</td>
            </tr>
          </>,
        ),
      )}
      {section(
        "machines",
        table(
          ["machine", "clock.percent", "count", "toBuild"],
          machines.map((row) => (
            <tr key={`${row.name}:${row.clock}`}>
              <th scope="row">
                <Part iconDir={iconDir} part={row.name} />
              </th>
              <td>{amount(row.clock)}</td>
              <td>{amount(row.count)}</td>
              <td>{amount(row.built)}</td>
            </tr>
          )),
        ),
      )}
      {section(
        "buildCosts",
        table(
          ["part", "count"],
          costs.map((cost) => (
            <tr key={cost.part}>
              <th scope="row">
                <Part iconDir={iconDir} part={cost.part} />
              </th>
              <td>{amount(cost.amount)}</td>
            </tr>
          )),
        ),
      )}
    </>
  );
}

/** What the factory, or a part of it, adds up to. Docked at the right. */
export default function SummaryPanel({ iconDir }: { iconDir: string }) {
  const t = useT();
  const panel = useSettingsStore((s) => s.settings.summary);
  const change = useSettingsStore((s) => s.change);
  const summary = useSummaryStore((s) => s.summary);
  if (!panel.open) return null;

  return (
    <aside className={styles.panel} aria-label={t("summary")}>
      <header>
        <h2>{t("summary")}</h2>
        <select
          aria-label={t("scope")}
          value={panel.scope}
          onChange={(e) => {
            const scope = e.target.value as SummaryScope;
            change({ summary: { ...panel, scope } });
          }}
        >
          {SCOPES.map(([scope, text]) => (
            <option key={scope} value={scope}>
              {t(text)}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label={`${t("close")}: ${t("summary")}`}
          title={t("close")}
          onClick={() => change({ summary: { ...panel, open: false } })}
        >
          ×
        </button>
      </header>
      <div className={styles.body}>
        {summary ? (
          <Totals iconDir={iconDir} summary={summary} />
        ) : (
          <p className={styles.note}>{t("noNumbers")}</p>
        )}
      </div>
    </aside>
  );
}
