import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import type { Design, Entry, Goal, Outcome, RecipeList } from "../ipc/types";
import { formatAmount } from "../lib/amount";
import { useT, type Key } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { isValidLimit } from "../plan/operations";
import {
  ENDLESS,
  isPositive,
  isReady,
  isValidClock,
  useOptimiserStore,
  type Form,
} from "../state/optimiserStore";
import { useSettingsStore } from "../state/settingsStore";
import AmountText from "./AmountText";
import Glyph from "./Glyph";
import { useDismiss } from "./useDismiss";
import styles from "./Optimiser.module.css";

const GOALS: Record<Goal, Key> = {
  resources: "optimiser.fewestResources",
  machines: "optimiser.fewestMachines",
  power: "optimiser.leastPower",
};

/** One of a few, as one control. */
function Segments<T extends string | boolean>({
  label,
  value,
  options,
  onChoose,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChoose: (value: T) => void;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className="segments">
      {options.map(([option, text]) => (
        <label key={String(option)}>
          <input
            type="radio"
            name={name}
            checked={option === value}
            onChange={() => onChoose(option)}
          />
          {text}
        </label>
      ))}
    </div>
  );
}

function Part({ iconDir, part }: { iconDir: string; part: string }) {
  const t = useT();
  return (
    <span className={styles.part}>
      <img src={iconSrc(iconDir, part)} alt="" />
      {t(part)}
    </span>
  );
}

/** The alternate recipes to tick, for who does not import a save. */
function Unlocked({ recipes }: Pick<RecipeList, "recipes">) {
  const t = useT();
  const unlocked = useSettingsStore((s) => s.settings.alternates);
  const unlock = useOptimiserStore((s) => s.unlock);
  const [search, setSearch] = useState("");
  const names = recipes.filter((r) => r.alternate).map((r) => r.name);
  const wanted = search.trim().toLowerCase();
  const shown = names
    .filter((name) =>
      [name, t(name)].some((text) => text.toLowerCase().includes(wanted)),
    )
    .sort((a, b) => t(a).localeCompare(t(b)));
  return (
    <details>
      <summary>
        {t("optimiser.unlocked")}:{" "}
        {names.filter((name) => unlocked.includes(name)).length} /{" "}
        {names.length}
      </summary>
      <div className={styles.row}>
        <input
          type="search"
          aria-label={t("searchRecipes")}
          placeholder={t("searchRecipes")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="button" onClick={() => unlock(names)}>
          {t("optimiser.tickAll")}
        </button>
        <button type="button" onClick={() => unlock([])}>
          {t("optimiser.tickNone")}
        </button>
      </div>
      <ul className={styles.ticks}>
        {shown.map((name) => (
          <li key={name}>
            <label>
              <input
                type="checkbox"
                checked={unlocked.includes(name)}
                onChange={(e) =>
                  unlock(
                    e.target.checked
                      ? [...unlocked, name]
                      : unlocked.filter((other) => other !== name),
                  )
                }
              />
              {t(name)}
            </label>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Card({
  iconDir,
  design,
  form,
}: {
  iconDir: string;
  design: Design;
  form: Form;
}) {
  const t = useT();
  const place = useOptimiserStore((s) => s.place);
  const amount = (value: string) => (
    <AmountText amount={value} place="summary" />
  );
  // All decimals that were asked for, whatever the settings say.
  const made = (value: string) =>
    form.round === "off"
      ? amount(value)
      : formatAmount(value, {
          style: "decimal",
          decimals: form.decimals,
          rounding: "nearest",
        });
  const list = (
    title: Key,
    parts: { part: string; perMinute: string }[],
    show: (value: string) => ReactNode = amount,
    note?: (index: number) => ReactNode,
  ) =>
    parts.length > 0 && (
      <>
        <h4>{t(title)}</h4>
        <ul>
          {parts.map(({ part, perMinute }, i) => (
            <li key={`${part}:${i}`}>
              <Part iconDir={iconDir} part={part} />
              <span>
                {show(perMinute)} {t("perMinute.short")}
              </span>
              {note?.(i)}
            </li>
          ))}
        </ul>
      </>
    );

  return (
    <section className={styles.card} aria-label={t(GOALS[design.goal])}>
      <h3>{t(GOALS[design.goal])}</h3>
      <dl>
        <div>
          <dt>{t("machines")}</dt>
          <dd>{amount(design.machines)}</dd>
        </div>
        <div>
          <dt>{t("power")}</dt>
          <dd>
            <AmountText amount={design.power} place="power" /> MW
          </dd>
        </div>
      </dl>
      <button type="button" onClick={() => place(design)}>
        {t("optimiser.place")}
      </button>
      {list("optimiser.makes", design.products, made)}
      {list("optimiser.needs", design.supplied, amount, (i) => {
        const { over } = design.supplied[i];
        return (
          over !== "0" && (
            <small className={styles.warning}>
              {t("optimiser.over")}: {amount(over)} {t("perMinute.short")}
            </small>
          )
        );
      })}
      {list("optimiser.left", design.left, amount, (i) => (
        <small>
          {t(
            design.left[i].fluid
              ? "optimiser.left.fluid"
              : "optimiser.left.solid",
          )}
        </small>
      ))}
      <details>
        <summary>
          {t("optimiser.recipes")}: {design.recipes.length}
        </summary>
        <ul>
          {design.recipes.map((r, i) => (
            // A recipe is there twice if some of its machines make what is left over.
            <li key={i}>
              <span className={styles.part}>
                <span>
                  {t(r.recipe)}
                  {r.alternate && (
                    <em className={styles.alternate}>
                      {t("recipe.alternate")}
                    </em>
                  )}
                  <small>{t(r.machine)}</small>
                </span>
              </span>
              <span>
                {amount(r.count)} × {amount(r.clock)}%
              </span>
            </li>
          ))}
        </ul>
      </details>
      <details>
        <summary>{t("buildCosts")}</summary>
        <ul>
          {design.cost.map((cost) => (
            <li key={cost.part}>
              <Part iconDir={iconDir} part={cost.part} />
              {amount(cost.amount)}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

/** Why there is no design, and what to change. */
function Refusal({
  outcome,
  form,
}: {
  outcome: Exclude<Outcome, { type: "designs" }>;
  form: Form;
}) {
  const t = useT();
  const fill = (key: Key, values: Record<string, string>) =>
    t(key).replace(/\{(\w+)\}/g, (all, name: string) => values[name] ?? all);
  switch (outcome.type) {
    case "impossible":
      return (
        <>
          <p>
            {fill(
              outcome.needs.length
                ? "optimiser.impossible"
                : "optimiser.impossible.always",
              { part: t(outcome.part) },
            )}
          </p>
          <ul>
            {outcome.needs.map(({ type, name }) => (
              <li key={`${type}:${name}`}>
                {fill(`optimiser.need.${type}`, { name: t(name) })}
              </li>
            ))}
          </ul>
        </>
      );
    case "short":
      return (
        <p>
          {fill("optimiser.short", {
            percent: formatAmount(outcome.percent, {
              style: "decimal",
              decimals: 2,
              rounding: "down",
            }),
            parts: outcome.parts.map(t).join(", "),
          })}
        </p>
      );
    case "unlimited":
      return <p>{t("optimiser.unlimited")}</p>;
    case "nothing":
      return (
        <p>
          {fill("optimiser.nothing", {
            least: outcome.least
              .map((least, i) => {
                const decimals = {
                  style: "decimal",
                  decimals: 10,
                  rounding: "nearest",
                } as const;
                const part = form.products[i]?.part ?? "";
                return `${formatAmount(least, decimals)} ${t(part)}`;
              })
              .join(", "),
          })}
        </p>
      );
  }
}

/** Designs the best factory for what is asked. */
export default function Optimiser({ iconDir, recipes }: RecipeList) {
  const t = useT();
  const { catalogue, form, running, importing, outcome, error } =
    useOptimiserStore();
  const { change, run, stop, importSave } = useOptimiserStore();
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = useRef(() => useOptimiserStore.getState().show(false)).current;
  const ref = useDismiss<HTMLDivElement>(close);
  useEffect(() => () => opener?.focus(), [opener]);
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (outcome) results.current?.scrollIntoView?.({ block: "nearest" });
  }, [outcome]);

  const byName = (a: string, b: string) => t(a).localeCompare(t(b));
  const parts = [
    ...new Set(
      recipes.flatMap((r) => [...r.inputs, ...r.outputs]).map((p) => p.part),
    ),
  ];
  const products = form.products.map((p) => p.part);
  const elsewhere = form.elsewhere.map((p) => p.part);

  const field = (
    label: string,
    control: (id: string) => ReactNode,
    id: Key,
  ) => (
    <div className={styles.field}>
      <label htmlFor={`optimiser-${id}`}>{label}</label>
      {control(`optimiser-${id}`)}
    </div>
  );

  /** Adds one of the parts to a list as soon as it is chosen. */
  const add = (
    label: string,
    options: string[],
    onAdd: (part: string) => void,
  ) => (
    <select aria-label={label} value="" onChange={(e) => onAdd(e.target.value)}>
      <option value="" disabled>
        {label}…
      </option>
      {[...options].sort(byName).map((part) => (
        <option key={part} value={part}>
          {t(part)}
        </option>
      ))}
    </select>
  );

  const remove = (part: string, onRemove: () => void) => (
    <button
      type="button"
      className="ghost"
      aria-label={`${t("edit.delete")}: ${t(part)}`}
      title={t("edit.delete")}
      onClick={onRemove}
    >
      <Glyph name="cross" />
    </button>
  );

  const entry = (
    part: string,
    value: string,
    valid: boolean,
    onValue: (perMinute: string) => void,
    placeholder?: string,
  ) => (
    <input
      aria-label={`${t(part)}: ${t("perMinute")}`}
      aria-invalid={!valid}
      autoComplete="off"
      spellCheck={false}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onValue(e.target.value)}
    />
  );

  const entries = (
    list: Entry[],
    unit: string,
    valid: (text: string) => boolean,
    onList: (list: Entry[]) => void,
    placeholder?: string,
  ) =>
    list.length > 0 && (
      <ul className={styles.entries}>
        {list.map(({ part, perMinute }) => (
          <li key={part}>
            <Part iconDir={iconDir} part={part} />
            {entry(
              part,
              perMinute,
              valid(perMinute),
              (text) =>
                onList(
                  list.map((e) =>
                    e.part === part ? { part, perMinute: text } : e,
                  ),
                ),
              placeholder,
            )}
            <span>{unit}</span>
            {remove(part, () => onList(list.filter((e) => e.part !== part)))}
          </li>
        ))}
      </ul>
    );

  const rates = form.by === "rates";
  const message = error && t(`optimiser.error.${error.kind}`);

  return (
    <div className={styles.backdrop}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="optimiser-title"
        tabIndex={-1}
        className={styles.panel}
      >
        <header>
          <h1 id="optimiser-title">{t("optimiser")}</h1>
          <button type="button" autoFocus onClick={close}>
            {t("close")}
          </button>
        </header>
        <p>{t("optimiser.about")}</p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (running) stop();
            else void run();
          }}
        >
          <div className={styles.columns}>
            <section aria-labelledby="optimiser-what">
              <h2 id="optimiser-what">{t("optimiser.what")}</h2>
              <Segments
                label={t("optimiser.what")}
                value={form.by}
                options={[
                  ["rates", t("optimiser.byRates")],
                  ["available", t("optimiser.byAvailable")],
                ]}
                onChoose={(by) => change({ by })}
              />
              <p>{t(rates ? "optimiser.rates" : "optimiser.shares")}</p>
              {entries(
                form.products,
                rates ? t("perMinute.short") : t("optimiser.share"),
                isPositive,
                (list) => change({ products: list }),
              )}
              {add(
                t("optimiser.addProduct"),
                (catalogue?.products ?? []).filter(
                  (p) => !products.includes(p) && !elsewhere.includes(p),
                ),
                (part) =>
                  change({
                    products: [
                      ...form.products,
                      { part, perMinute: rates ? "10" : "1" },
                    ],
                  }),
              )}
              {!rates && (
                <>
                  <h3>{t("optimiser.available")}</h3>
                  <p>{t("optimiser.available.help")}</p>
                  <ul className={`${styles.entries} ${styles.raw}`}>
                    {[...(catalogue?.raw ?? [])].sort(byName).map((part) => {
                      const value = form.available[part] ?? "";
                      return (
                        <li key={part}>
                          <Part iconDir={iconDir} part={part} />
                          {entry(
                            part,
                            value,
                            isValidLimit(value),
                            (text) =>
                              change({
                                available: { ...form.available, [part]: text },
                              }),
                            part === ENDLESS ? "∞" : "0",
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              <h3>{t("optimiser.elsewhere")}</h3>
              <p>{t("optimiser.elsewhere.help")}</p>
              {entries(
                form.elsewhere,
                t("perMinute.short"),
                isValidLimit,
                (list) => change({ elsewhere: list }),
                "∞",
              )}
              {add(
                t("optimiser.addPart"),
                parts.filter(
                  (p) => !products.includes(p) && !elsewhere.includes(p),
                ),
                (part) =>
                  change({
                    elsewhere: [...form.elsewhere, { part, perMinute: "" }],
                  }),
              )}
            </section>

            <section aria-labelledby="optimiser-with">
              <h2 id="optimiser-with">{t("optimiser.with")}</h2>
              <h3>{t("optimiser.alternates")}</h3>
              <Segments
                label={t("optimiser.alternates")}
                value={form.all}
                options={[
                  [false, t("optimiser.onlyUnlocked")],
                  [true, t("optimiser.all")],
                ]}
                onChoose={(all) => change({ all })}
              />
              {!form.all && (
                <>
                  <p>{t("optimiser.import.help")}</p>
                  <button
                    type="button"
                    aria-busy={importing}
                    disabled={importing}
                    onClick={() => void importSave()}
                  >
                    {t(importing ? "optimiser.importing" : "optimiser.import")}…
                  </button>
                  <Unlocked recipes={recipes} />
                </>
              )}
              <h3>{t("optimiser.avoid")}</h3>
              <p>{t("optimiser.avoid.help")}</p>
              {form.avoid.length > 0 && (
                <ul className={styles.chips}>
                  {form.avoid.map((part) => (
                    <li key={part}>
                      <Part iconDir={iconDir} part={part} />
                      {remove(part, () =>
                        change({
                          avoid: form.avoid.filter((p) => p !== part),
                        }),
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {add(
                t("optimiser.addPart"),
                parts.filter((p) => !form.avoid.includes(p)),
                (part) => change({ avoid: [...form.avoid, part] }),
              )}
              <h3>{t("optimiser.limits")}</h3>
              {field(
                t("optimiser.tier"),
                (id) => (
                  <select
                    id={id}
                    value={form.maxTier ?? ""}
                    onChange={(e) =>
                      change({
                        maxTier: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                  >
                    <option value="">{t("optimiser.noLimit")}</option>
                    {Array.from(
                      { length: (catalogue?.tier ?? -1) + 1 },
                      (_, tier) => (
                        <option key={tier} value={tier}>
                          {tier}
                        </option>
                      ),
                    )}
                  </select>
                ),
                "tier",
              )}
              {field(
                t("optimiser.clock"),
                (id) => (
                  <input
                    id={id}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={!isValidClock(form.clock)}
                    value={form.clock}
                    onChange={(e) => change({ clock: e.target.value })}
                  />
                ),
                "clock",
              )}
              {field(
                t("optimiser.round"),
                (id) => (
                  <select
                    id={id}
                    value={form.round}
                    onChange={(e) =>
                      change({ round: e.target.value as Form["round"] })
                    }
                  >
                    <option value="off">{t("optimiser.round.off")}</option>
                    <option value="down">{t("optimiser.round.down")}</option>
                    <option value="up">{t("optimiser.round.up")}</option>
                  </select>
                ),
                "round",
              )}
              {form.round !== "off" && (
                <>
                  {field(
                    t("optimiser.decimals"),
                    (id) => (
                      <select
                        id={id}
                        value={form.decimals}
                        onChange={(e) =>
                          change({ decimals: Number(e.target.value) })
                        }
                      >
                        {Array.from({ length: 11 }, (_, n) => (
                          <option key={n}>{n}</option>
                        ))}
                      </select>
                    ),
                    "decimals",
                  )}
                  <p>{t("optimiser.round.help")}</p>
                </>
              )}
              {field(
                t("optimiser.as"),
                (id) => (
                  <select
                    id={id}
                    value={form.blueprint ? "Blueprint" : "Outpost"}
                    onChange={(e) =>
                      change({ blueprint: e.target.value === "Blueprint" })
                    }
                  >
                    <option value="Outpost">{t("Outpost")}</option>
                    <option value="Blueprint">{t("Blueprint")}</option>
                  </select>
                ),
                "as",
              )}
            </section>
          </div>

          <div className={styles.run}>
            {running && <span role="status">{t("optimiser.running")}</span>}
            {/* One button for both, so that it keeps the focus. */}
            <button
              type="submit"
              className={running ? undefined : styles.primary}
              disabled={!catalogue || !isReady(form)}
            >
              {t(running ? "stop" : "optimiser.run")}
            </button>
          </div>
        </form>

        {error && (
          <p role="alert" className={styles.error}>
            {message === `optimiser.error.${error.kind}`
              ? `${t("optimiser.error")}: ${error.message}`
              : message}
          </p>
        )}
        <div ref={results}>
          {outcome &&
            (outcome.type === "designs" ? (
              <>
                <div className={styles.cards}>
                  {outcome.designs.map((design) => (
                    <Card
                      key={design.goal}
                      iconDir={iconDir}
                      design={design}
                      form={form}
                    />
                  ))}
                </div>
                <p>{t("optimiser.notCounted")}</p>
              </>
            ) : (
              <div role="alert" className={styles.refusal}>
                <Refusal outcome={outcome} form={form} />
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
