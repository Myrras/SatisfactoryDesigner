import { useState, type ReactNode } from "react";

import type {
  Design,
  Fix,
  Form,
  Goal,
  Outcome,
  PartRate,
  RecipeList,
} from "../ipc/types";
import { approximate, formatAmount } from "../lib/amount";
import * as q from "../lib/fraction";
import { useT, type Key } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { isPower } from "../lib/power";
import { extraction, type Extraction } from "../plan/extraction";
import type { Context } from "../plan/machines";
import { useOptimiserStore } from "../state/optimiserStore";
import { useSettingsStore } from "../state/settingsStore";
import AmountText from "./AmountText";
import { describeLine } from "./describe";
import { fill, usePart } from "./usePart";
import styles from "./Optimiser.module.css";

const GOALS: Record<Goal, Key> = {
  resources: "optimiser.fewestResources",
  machines: "optimiser.fewestMachines",
  power: "optimiser.leastPower",
};

export function Part({
  iconDir,
  part,
  children,
}: {
  iconDir: string;
  part: string;
  /** What is under the name. */
  children?: ReactNode;
}) {
  const { name, icon } = usePart();
  return (
    <span className={styles.part}>
      <img src={iconSrc(iconDir, icon(part))} alt="" />
      <span>
        {name(part)}
        {children}
      </span>
    </span>
  );
}

const amount = (value: string) => <AmountText amount={value} place="summary" />;

/** One line of the comparison: a cell for each design. */
interface Row {
  id: string;
  head: ReactNode;
  /** The amounts, to mark the lowest. */
  values?: string[];
  cells: ReactNode[];
}

/** The rows with a title above them, which can hide them. */
function Group({
  title,
  rows,
  folds,
  children,
}: {
  title: string;
  rows: Row[];
  folds?: boolean;
  /** Beside the title. */
  children?: ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(!folds);
  if (!rows.length) return null;
  return (
    <tbody>
      <tr className={styles.group}>
        <th scope="rowgroup">
          {folds ? (
            <button
              type="button"
              className="ghost"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {title} ({rows.length})
            </button>
          ) : (
            title
          )}
        </th>
        <td colSpan={3}>{children}</td>
      </tr>
      {open &&
        rows.map(({ id, head, values, cells }) => {
          const sizes = values?.map(approximate) ?? [];
          const least = Math.min(...sizes);
          // Nothing stands out where all are the same.
          const best = sizes.some((size) => size > least);
          return (
            <tr key={id}>
              <th scope="row">{head}</th>
              {cells.map((cell, i) => (
                <td
                  key={i}
                  data-best={(best && sizes[i] === least) || undefined}
                >
                  {cell}
                  {best && sizes[i] === least && (
                    <span className={styles.hidden}>
                      {" "}
                      ({t("optimiser.lowest")})
                    </span>
                  )}
                </td>
              ))}
            </tr>
          );
        })}
    </tbody>
  );
}

/** Which miners, and on what nodes. All designs are counted again at once. */
function Extractors({
  iconDir,
  used,
  context,
}: {
  iconDir: string;
  used: Extraction[];
  context: Context;
}) {
  const t = useT();
  const { settings, change } = useSettingsStore();
  const kinds = new Map(used.map((e) => [e.key, e]));
  return [...kinds].map(([key, { machine, capacity }]) => {
    const info = key && context.machines.get(key);
    if (!info) return null;
    const choose = (
      field: "machine" | "capacity",
      value: string | undefined,
      names: string[],
    ) =>
      names.length > 1 && (
        <select
          aria-label={`${t(key)}: ${t(field === "machine" ? "variant" : "capacity")}`}
          value={value}
          onChange={(e) =>
            change({
              extraction: {
                ...settings.extraction,
                [key]: { ...settings.extraction[key], [field]: e.target.value },
              },
            })
          }
        >
          {names.map((name) => (
            <option key={name} value={name}>
              {t(name)}
            </option>
          ))}
        </select>
      );
    const marks = info.variants.map((v) => v.name);
    return (
      <div key={key} className={styles.extractor}>
        <img src={iconSrc(iconDir, machine)} alt="" />
        {choose("machine", machine, marks) || <span>{t(machine)}</span>}
        {choose(
          "capacity",
          capacity,
          info.capacities.map((c) => c.name),
        )}
      </div>
    );
  });
}

/** The designs beside each other, with the same things on the same line. */
function Comparison({
  designs,
  form,
  iconDir,
  recipes,
  machines,
  fluids,
}: { designs: Design[]; form: Form } & RecipeList) {
  const t = useT();
  const place = useOptimiserStore((s) => s.place);
  const settings = useSettingsStore((s) => s.settings);
  const context: Context = {
    recipes: new Map(recipes.map((r) => [r.name, r])),
    machines: new Map(machines.map((m) => [m.name, m])),
  };
  const piped = new Set(fluids);
  // All decimals that were asked for, whatever the settings say.
  const made = (value: string) =>
    form.round === "off"
      ? amount(value)
      : formatAmount(value, {
          style: "decimal",
          decimals: form.decimals,
          rounding: "nearest",
        });
  const watts = (value: string) => (
    <>
      <AmountText amount={value} place="power" /> MW
    </>
  );

  /** What is burnt so that it is not left over can make more than there has to be. */
  const more = (design: Design) => {
    const asked = design.products
      .filter((p) => isPower(p.part))
      .reduce<q.Fraction | null>((sum, { perMinute }) => {
        const rate = q.parse(perMinute);
        return sum && rate && q.add(sum, rate);
      }, q.fraction(0n));
    const made = q.parse(design.made);
    if (!asked || !made || made.n * asked.d <= asked.n * made.d) return null;
    return (
      <small>
        {fill(t, "optimiser.power.more", {
          asked: formatAmount(q.text(asked)),
        })}
      </small>
    );
  };
  const power = (
    id: "power" | "made" | "net",
    title: Key,
    note?: ReactNode,
  ): Row => ({
    id,
    head: (
      <>
        {t(title)} {note}
      </>
    ),
    values: id === "power" ? designs.map((d) => d.power) : undefined,
    cells: designs.map((d) => (
      <>
        {watts(d[id])}
        {id === "made" && more(d)}
      </>
    )),
  });

  /** A line for each part that is in one of the designs. */
  const parts = <T extends { part: string }>(
    pick: (design: Design) => T[],
    size: ((item: T) => string) | undefined,
    show: (item: T) => ReactNode,
    note?: (part: string, items: (T | undefined)[]) => ReactNode,
  ): Row[] =>
    [...new Set(designs.flatMap((d) => pick(d).map((p) => p.part)))].map(
      (part) => {
        const items = designs.map((d) => pick(d).find((p) => p.part === part));
        return {
          id: part,
          head: (
            <Part iconDir={iconDir} part={part}>
              {note?.(part, items)}
            </Part>
          ),
          values: size && items.map((item) => (item ? size(item) : "0")),
          cells: items.map((item) => (item ? show(item) : "0")),
        };
      },
    );

  const dig = ({ part, perMinute }: PartRate) =>
    extraction(part, perMinute, context, piped, settings);
  const line = (rate: PartRate) => {
    const found = dig(rate);
    if (!found) return null;
    const { count, last, line } = found;
    const belt = line && describeLine(line, t);
    return (
      <small title={belt?.full}>
        {formatAmount(count)}×
        {last &&
          fill(t, count === "1" ? "optimiser.at" : "optimiser.last", {
            clock: formatAmount(last),
          })}
        {belt && ` · ${belt.short}`}
      </small>
    );
  };
  const digger = (part: string) => {
    const found = dig({ part, perMinute: "1" });
    if (!found) return null;
    const { machine, capacity } = found;
    const nodes =
      capacity &&
      fill(t, "optimiser.nodes", { purity: t(capacity).toLowerCase() });
    return <small>{[t(machine), nodes].filter(Boolean).join(", ")}</small>;
  };
  /** What is mined, or what is made elsewhere. A part can be both. */
  const supplies = (raw: boolean) =>
    parts(
      (d) => d.supplied.filter((s) => s.raw === raw),
      (s) => s.perMinute,
      (s) => (
        <>
          {amount(s.perMinute)}
          {s.over !== "0" && (
            <small className={styles.warning}>
              {t("optimiser.over")}: {amount(s.over)}
            </small>
          )}
          {raw && line(s)}
        </>
      ),
      (part) =>
        raw ? digger(part) : <small>{t("optimiser.elsewhere")}</small>,
    ).map((row) => ({ ...row, id: `${row.id}:${raw}` }));
  const raw = designs.flatMap((d) => d.supplied.filter((s) => s.raw));
  const diggers = raw.flatMap((supplied) => dig(supplied) ?? []);

  /** A recipe is there twice if some of its machines make what is left over. */
  const runs = (
    generators: boolean,
    head: (recipe: Design["recipes"][number]) => ReactNode,
  ): Row[] => {
    const all = designs.map((d) =>
      d.recipes.filter((r) => !!r.burns.length === generators),
    );
    const kinds = new Map(all.flat().map((r) => [r.recipe, r]));
    return [...kinds.values()].map((kind) => ({
      id: kind.recipe,
      head: head(kind),
      cells: all.map((list) => {
        const own = list.filter((r) => r.recipe === kind.recipe);
        if (!own.length) return "–";
        return own.map((r, i) => (
          <div key={i}>
            {amount(r.count)} × {amount(r.clock)}%
            {r.burns.map((fuel) => (
              <small key={fuel.part}>
                {amount(fuel.perMinute)}{" "}
                {t(piped.has(fuel.part) ? "cubicPerMinute" : "perMinute.short")}{" "}
                {t(fuel.part)}
              </small>
            ))}
          </div>
        ));
      }),
    }));
  };

  return (
    <>
      <table className={styles.table}>
        <thead>
          <tr>
            <td />
            {designs.map((design) => (
              <th key={design.goal} scope="col">
                {t(GOALS[design.goal])}
                <button
                  type="button"
                  aria-label={`${t("optimiser.place")}: ${t(GOALS[design.goal])}`}
                  onClick={() => place(design)}
                >
                  {t("optimiser.place")}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <Group
          title={t("optimiser.makes")}
          rows={parts(
            (d) => d.products,
            undefined,
            ({ part, perMinute }) => (
              <>
                {made(perMinute)} {isPower(part) ? "MW" : t("perMinute.short")}
              </>
            ),
          )}
        />
        <Group
          title={t("optimiser.total")}
          rows={[
            {
              id: "machines",
              head: t("machines"),
              values: designs.map((d) => d.machines),
              cells: designs.map((d) => amount(d.machines)),
            },
            power(
              "power",
              "optimiser.power.used",
              <small>{t("optimiser.power.without")}</small>,
            ),
            ...(designs.some((d) => d.made !== "0")
              ? [
                  power("made", "optimiser.power.made"),
                  power("net", "optimiser.power.net"),
                ]
              : []),
          ]}
        />
        <Group
          title={t("optimiser.generators")}
          rows={runs(true, (r) => (
            <Part iconDir={iconDir} part={r.machine}>
              <small>{t(r.recipe)}</small>
            </Part>
          ))}
        />
        <Group
          title={t("optimiser.needs")}
          rows={[true, false].flatMap(supplies)}
        >
          <div className={styles.extractors}>
            <Extractors iconDir={iconDir} used={diggers} context={context} />
          </div>
        </Group>
        <Group
          title={t("optimiser.left")}
          rows={parts(
            (d) => d.left,
            (left) => left.perMinute,
            (left) => amount(left.perMinute),
            (_, items) => (
              <small>
                {t(
                  items.some((left) => left?.fluid)
                    ? "optimiser.left.fluid"
                    : "optimiser.left.solid",
                )}
              </small>
            ),
          )}
        />
        <Group
          folds
          title={t("optimiser.recipes")}
          rows={runs(false, (r) => (
            <>
              {t(r.recipe)}
              {r.alternate && (
                <em className={styles.alternate}>{t("recipe.alternate")}</em>
              )}
              <small>{t(r.machine)}</small>
            </>
          ))}
        />
        <Group
          folds
          title={t("buildCosts")}
          rows={parts(
            (d) => d.cost,
            (cost) => cost.amount,
            (cost) => amount(cost.amount),
          )}
        />
      </table>
      <p>
        {t("optimiser.notCounted")}
        {diggers.some((d) => d.key) && ` ${t("optimiser.extraction.help")}`}
      </p>
    </>
  );
}

/** What to change to get a design after all. */
function Advice({ fix, onApply }: { fix: Fix; onApply: () => void }) {
  const t = useT();
  const { of } = usePart();
  const apply = useOptimiserStore((s) => s.apply);
  return (
    <>
      <p>{t("optimiser.fix")}</p>
      <ul>
        {fix.changes.map(({ type, name, perMinute }) => (
          <li key={`${type}:${name}`}>
            {t(`optimiser.fix.${type}`)} <strong>{t(String(name))}</strong>
            {perMinute && (
              <>
                , {amount(perMinute)} {t("perMinute.short")}
              </>
            )}
          </li>
        ))}
      </ul>
      {fix.makes.length > 0 && (
        <p>
          {fill(t, "optimiser.fix.makes", {
            products: fix.makes
              .map((p) => of(p.part, formatAmount(p.perMinute)))
              .join(", "),
          })}
        </p>
      )}
      <button
        type="button"
        onClick={() => {
          onApply();
          apply(fix);
        }}
      >
        {t("optimiser.fix.apply")}
      </button>
    </>
  );
}

/** Why there is no design. */
function useRefusal(form: Form) {
  const t = useT();
  const { name, of } = usePart();
  return (outcome: Exclude<Outcome, { type: "designs" }>) => {
    switch (outcome.type) {
      case "impossible":
        return fill(t, "optimiser.impossible", { part: name(outcome.part) });
      case "short":
        return fill(t, "optimiser.short", {
          percent: formatAmount(outcome.percent, {
            style: "decimal",
            decimals: 2,
            rounding: "down",
          }),
          parts: outcome.parts.map(t).join(", "),
        });
      case "unlimited":
        return fill(t, "optimiser.unlimited", {
          parts: outcome.parts.map(t).join(", "),
        });
      case "nothing": {
        const least = outcome.least.map((least, i) =>
          of(
            form.products[i]?.part ?? "",
            formatAmount(least, {
              style: "decimal",
              decimals: 10,
              rounding: "nearest",
            }),
          ),
        );
        return fill(t, "optimiser.nothing", { least: least.join(", ") });
      }
    }
  };
}

/** What came out, or why nothing did. */
export default function OptimiserResults({
  list,
  outcome,
  form,
  onApply,
}: {
  list: RecipeList;
  outcome: Outcome;
  form: Form;
  /** The button for it goes, and the focus with it. */
  onApply: () => void;
}) {
  const refusal = useRefusal(form);
  if (outcome.type === "designs") {
    return <Comparison designs={outcome.designs} form={form} {...list} />;
  }
  return (
    <div role="alert" className={styles.refusal}>
      <p>{refusal(outcome)}</p>
      {"fix" in outcome && outcome.fix && (
        <Advice fix={outcome.fix} onApply={onApply} />
      )}
    </div>
  );
}
