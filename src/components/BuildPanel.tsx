import { useState } from "react";

import type { RecipeList } from "../ipc/types";
import { formatHonest } from "../lib/amount";
import { useT, type Key } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import {
  canvasFinder,
  groupTotals,
  isMachine,
  lineFor,
  machineCounter,
  progress,
  type Progress,
} from "../plan/build";
import type { Recipes } from "../plan/operations";
import { usePlanStore } from "../state/planStore";
import { useSettingsStore } from "../state/settingsStore";
import { useSummaryStore } from "../state/summaryStore";
import { describe, describeLine } from "./describe";
import Glyph from "./Glyph";
import styles from "./SidePanel.module.css";

/** What a row of a side panel leads to. */
export type Spot = { node: string } | { connection: string };

interface Entry {
  key: string;
  spot: Spot;
  icon: string;
  name: string;
  /** The outpost it is in. */
  place?: string;
  /** `null` if there is no number. */
  count: bigint | null;
  /** The mark a line needs. */
  mark?: string;
}

interface Group {
  name: string;
  icon: string;
  entries: Entry[];
}

/** The known ones added up; `13+` when there are more. */
function total(entries: Entry[]) {
  const known = entries.map((e) => e.count).filter((c) => c !== null);
  if (!known.length) return "?";
  const sum = known.reduce((a, b) => a + b).toLocaleString("en-US");
  return known.length < entries.length ? `${sum}+` : sum;
}

/** How far the factory is built, and what is left of it. */
export default function BuildPanel({
  iconDir,
  fluids,
  recipes,
  onShow,
}: Pick<RecipeList, "iconDir" | "fluids"> & {
  recipes: Recipes;
  onShow: (spot: Spot) => void;
}) {
  const t = useT();
  const plan = usePlanStore((s) => s.plan);
  const result = usePlanStore((s) => s.result);
  const counted = useSummaryStore((s) => s.summary?.nodes);
  const format = useSettingsStore((s) => s.settings.numbers.connection);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const { machines, lines } = progress(plan).get(null)!;
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  const nameOf = (id: string) => {
    const node = byId.get(id)!;
    return node.title || describe(node, recipes, t).name;
  };
  const count = machineCounter(
    plan.nodes,
    result === "unknown" ? null : result,
    counted ?? {},
  );

  const gather = (into: Map<string, Group>, group: string, icon: string) => {
    if (!into.has(group)) into.set(group, { name: group, icon, entries: [] });
    return into.get(group)!.entries;
  };
  const place = (level: string | null) =>
    level === null ? undefined : nameOf(level);
  const byMachine = new Map<string, Group>();
  for (const node of plan.nodes) {
    if (!isMachine(node) || node.built) continue;
    const { name, building, icon } = describe(node, recipes, t);
    const recipe =
      node.kind.type === "recipe" ? recipes.get(node.kind.recipe) : undefined;
    gather(byMachine, (recipe && building) || name, icon).push({
      key: node.id,
      spot: { node: node.id },
      icon: (recipe?.outputs[0] ?? recipe?.inputs[0])?.part ?? icon,
      name: node.title || name,
      place: place(node.parent),
      count: count(node),
    });
  }
  const byPart = new Map<string, Group>();
  const canvas = canvasFinder(plan.nodes);
  for (const c of plan.connections) {
    if (c.built) continue;
    const flow = result === "unknown" ? null : result?.flows[c.id];
    const line = lineFor(flow, fluids.includes(c.part));
    gather(byPart, t(c.part || "anyPart"), c.part).push({
      key: c.id,
      spot: { connection: c.id },
      icon: c.part,
      name: `${nameOf(c.from.node)} → ${nameOf(c.to.node)}`,
      place: place(canvas(c.from)),
      count: 1n,
      mark: line ? describeLine(line, t).short : undefined,
    });
  }

  for (const g of groupTotals(
    plan,
    !result || result === "unknown" ? {} : result.flows,
  )) {
    if (g.built) continue;
    const fluid = fluids.includes(g.part);
    const per = t(fluid ? "cubicPerMinute" : "perMinute.short");
    gather(byPart, t(g.part || "anyPart"), g.part).unshift({
      key: `total:${g.id}`,
      spot: { connection: g.id },
      icon: g.part,
      name: `${t("groupTotal")}: ${formatHonest(g.amount, format)}${per}`,
      place: place(g.level),
      // Not one of the lines to check off.
      count: 0n,
      mark: describeLine(lineFor(g.amount, fluid)!, t).short,
    });
  }

  const bar = (label: Key, { built, all }: Progress) => (
    <div className={styles.progress} data-done={built === all || undefined}>
      <span id={`build-${label}`}>{t(label)}</span>
      <span>
        <b>{built}</b> / {all}
      </span>
      <progress aria-labelledby={`build-${label}`} max={all} value={built} />
    </div>
  );

  const list = (title: Key, groups: Map<string, Group>) =>
    groups.size > 0 && (
      <section>
        <h3>{t(title)}</h3>
        <ul>
          {[...groups.values()]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map(({ name, icon, entries }) => {
              const key = `${title}:${name}`;
              const shown = open.has(key);
              return (
                <li key={key}>
                  <button
                    type="button"
                    className={`ghost ${styles.group}`}
                    aria-expanded={shown}
                    onClick={() => {
                      const next = new Set(open);
                      if (!next.delete(key)) next.add(key);
                      setOpen(next);
                    }}
                  >
                    <Glyph name="chevron" />
                    <img src={iconSrc(iconDir, icon)} alt="" />
                    <span>{name}</span>
                    <b
                      title={
                        entries.some((e) => e.count === null)
                          ? t("leftOut")
                          : undefined
                      }
                    >
                      {total(entries)}×
                    </b>
                  </button>
                  {shown && (
                    <ul className={styles.entries}>
                      {entries.map((entry) => (
                        <li key={entry.key}>
                          <button
                            type="button"
                            className="ghost"
                            title={t("showOnCanvas")}
                            onClick={() => onShow(entry.spot)}
                          >
                            <img src={iconSrc(iconDir, entry.icon)} alt="" />
                            <span>
                              {entry.name}
                              {entry.place && <small>{entry.place}</small>}
                            </span>
                            {title === "machinesToBuild" && (
                              <b>{total([entry])}×</b>
                            )}
                            {entry.mark && <b>{entry.mark}</b>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
        </ul>
      </section>
    );

  const all = machines.all + lines.all;
  return (
    <aside className={styles.panel} aria-label={t("buildMode")}>
      <header>
        <Glyph name="hammer" />
        <h2>{t("buildMode")}</h2>
        <button
          type="button"
          onClick={() => usePlanStore.setState({ building: false })}
        >
          {t("done")}
        </button>
      </header>
      {all > 0 && (
        <div className={styles.bars}>
          {bar("machines", machines)}
          {bar("lines", lines)}
        </div>
      )}
      <div className={styles.body}>
        <p>
          {t(
            !all
              ? "nothingToBuild"
              : machines.built + lines.built === all
                ? "allBuilt"
                : "buildHelp",
          )}
        </p>
        {list("machinesToBuild", byMachine)}
        {list("linesToBuild", byPart)}
      </div>
    </aside>
  );
}
