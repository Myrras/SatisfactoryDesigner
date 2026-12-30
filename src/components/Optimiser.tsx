import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import type { Entry, Form, RecipeList } from "../ipc/types";
import { formatAmount } from "../lib/amount";
import { add as sum, fraction, parse, same, text } from "../lib/fraction";
import { useT, type Key } from "../lib/i18n";
import { isPower, powerFrom } from "../lib/power";
import { isValidLimit } from "../plan/operations";
import {
  EMPTY,
  ENDLESS,
  evenly,
  isPositive,
  isReady,
  isValidClock,
  useOptimiserStore,
} from "../state/optimiserStore";
import { useSettingsStore } from "../state/settingsStore";
import Glyph from "./Glyph";
import OptimiserResults, { Part } from "./OptimiserResults";
import PartPicker from "./PartPicker";
import { useDismiss } from "./useDismiss";
import { fill, usePart } from "./usePart";
import styles from "./Optimiser.module.css";

const ALL = fraction(100n);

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

/** Keeps the form under a name, and brings one back. */
function Setups() {
  const t = useT();
  const names = useSettingsStore((s) => s.settings.setups).map((s) => s.name);
  const { keep, load, forget } = useOptimiserStore();
  const [typed, setTyped] = useState("");
  /** Delete was pressed once. */
  const [sure, setSure] = useState(false);
  const name = typed.trim();
  const known = names.includes(name);
  const type = (text: string) => {
    setTyped(text);
    setSure(false);
  };
  const save = () => {
    setSure(false);
    if (name) keep(name);
  };
  return (
    <div className={styles.setups}>
      <select
        aria-label={t("optimiser.setup.load")}
        disabled={!names.length}
        // A menu: the same one can be opened again.
        value=""
        onChange={(e) => {
          load(e.target.value);
          type(e.target.value);
        }}
      >
        <option value="">{t("optimiser.setup.load")}…</option>
        {names.map((name) => (
          // The text alone loses double spaces.
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <input
        aria-label={t("optimiser.setup.name")}
        placeholder={t("optimiser.setup.name")}
        autoComplete="off"
        spellCheck={false}
        value={typed}
        onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          // It is in the form, which would start.
          e.preventDefault();
          if (!known) save();
        }}
      />
      <button type="button" disabled={!name} onClick={save}>
        {t(known ? "optimiser.setup.overwrite" : "optimiser.setup.save")}
      </button>
      {known && (
        <button
          type="button"
          className="ghost"
          aria-label={sure ? undefined : t("optimiser.setup.delete")}
          title={sure ? undefined : t("optimiser.setup.delete")}
          onBlur={() => setSure(false)}
          onClick={() => {
            setSure(!sure);
            if (sure) forget(name);
          }}
        >
          {sure ? t("optimiser.setup.sure") : <Glyph name="bin" />}
        </button>
      )}
    </div>
  );
}

/** Designs the best factory for what is asked. */
export default function Optimiser(list: RecipeList) {
  const { iconDir, recipes } = list;
  const t = useT();
  const { name } = usePart();
  const { catalogue, form, running, auto, importing, outcome, stale, error } =
    useOptimiserStore();
  const { change, run, stop, setAuto, importSave } = useOptimiserStore();
  const automatic = useSettingsStore((s) => s.settings.autoDesign);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = useRef(() => useOptimiserStore.getState().show(false)).current;
  const ref = useDismiss<HTMLDivElement>(close);
  useEffect(() => () => opener?.focus(), [opener]);
  const results = useRef<HTMLElement>(null);
  useEffect(() => {
    // They can be under the form. Not under the hands of who is still typing.
    if (outcome && !auto)
      results.current?.scrollIntoView?.({ block: "nearest" });
  }, [outcome, auto]);

  const byName = (a: string, b: string) => t(a).localeCompare(t(b));
  const parts = [
    ...new Set(
      recipes.flatMap((r) => [...r.inputs, ...r.outputs]).map((p) => p.part),
    ),
  ];
  const products = form.products.map((p) => p.part);
  const elsewhere = form.elsewhere.map((p) => p.part);
  /** With another number of products they share evenly again. */
  const setProducts = (list: Form["products"]) =>
    change({
      products: list.length === products.length ? list : evenly(list),
    });
  const shares = form.products.map((p) => parse(p.share));
  const total = shares.reduce((a, b) => a && b && sum(a, b), fraction(0n));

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
    <PartPicker
      label={label}
      iconDir={iconDir}
      parts={options}
      onChoose={onAdd}
    />
  );

  const remove = (part: string, onRemove: () => void) => (
    <button
      type="button"
      className="ghost"
      aria-label={`${t("edit.delete")}: ${name(part)}`}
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
    what: Key = isPower(part) ? "MW" : "perMinute",
  ) => (
    <input
      aria-label={`${name(part)}: ${t(what)}`}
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
    unit: string | undefined,
    valid: (text: string) => boolean,
    onList: (list: Entry[]) => void,
    placeholder?: string,
    what?: Key,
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
              what,
            )}
            <span>{unit ?? (isPower(part) ? "MW" : t("perMinute.short"))}</span>
            {remove(part, () => onList(list.filter((e) => e.part !== part)))}
          </li>
        ))}
      </ul>
    );

  const asked = catalogue
    ? [...catalogue.products, powerFrom(), ...Object.keys(catalogue.power)]
    : [];
  /** How many of the options that fold away are set. */
  const more = [
    form.elsewhere.length,
    form.avoid.length,
    form.maxTier !== EMPTY.maxTier,
    form.clock.trim() !== EMPTY.clock,
    form.round !== EMPTY.round,
    form.blueprint,
  ].filter(Boolean).length;
  const rates = form.by === "rates";
  const raw = (catalogue?.raw ?? [])
    .filter((part) => !form.avoid.includes(part))
    .sort(byName);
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
          <p>{t("optimiser.about")}</p>
          <button type="button" autoFocus onClick={close}>
            {t("close")}
          </button>
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            // One that runs is for this form already.
            if (!running) void run();
          }}
        >
          <div className={styles.inputs}>
            <Setups />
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
              <p>
                {t(rates ? "optimiser.rates" : "optimiser.shares")}{" "}
                {fill(t, "optimiser.power.help", {
                  power: t("optimiser.power.any"),
                })}
              </p>
              {entries(
                form.products.map((p) => ({
                  part: p.part,
                  perMinute: rates ? p.perMinute : p.share,
                })),
                rates ? undefined : "%",
                isPositive,
                (list) =>
                  setProducts(
                    list.map(({ part, perMinute }) => ({
                      ...form.products.find((p) => p.part === part)!,
                      [rates ? "perMinute" : "share"]: perMinute,
                    })),
                  ),
                undefined,
                rates ? undefined : "optimiser.share",
              )}
              {!rates && products.length > 0 && total && !same(total, ALL) && (
                <p role="status">
                  {t("optimiser.shares.total").replace(
                    "{total}",
                    formatAmount(text(total)),
                  )}
                </p>
              )}
              {add(
                t("optimiser.addProduct"),
                asked.filter(
                  (p) => !products.includes(p) && !elsewhere.includes(p),
                ),
                (part) =>
                  setProducts([
                    ...form.products,
                    {
                      part,
                      perMinute: isPower(part) ? "1000" : "10",
                      share: "",
                    },
                  ]),
              )}
              {!rates && (
                <>
                  <h3>{t("optimiser.available")}</h3>
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      checked={form.others}
                      onChange={(e) => change({ others: e.target.checked })}
                    />
                    {t("optimiser.others")}
                  </label>
                  <p>
                    {t(
                      form.others
                        ? "optimiser.available.others"
                        : "optimiser.available.help",
                    )}
                  </p>
                  <ul className={`${styles.entries} ${styles.raw}`}>
                    {raw.map((part) => {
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
                            form.others || part === ENDLESS ? "∞" : "0",
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>
            <section aria-labelledby="optimiser-with">
              <h2 id="optimiser-with">{t("optimiser.alternates")}</h2>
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
            </section>
            <details className={styles.more}>
              <summary>
                {t("optimiser.more")}
                {more > 0 && ` (${more})`}
              </summary>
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
              <h3>{t("optimiser.elsewhere")}</h3>
              <p>{t("optimiser.elsewhere.help")}</p>
              {entries(
                form.elsewhere,
                undefined,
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
              <div className={styles.fields}>
                {field(
                  t("optimiser.tier"),
                  (id) => (
                    <select
                      id={id}
                      value={form.maxTier ?? ""}
                      onChange={(e) =>
                        change({
                          maxTier: e.target.value
                            ? Number(e.target.value)
                            : null,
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
              </div>
            </details>
          </div>

          <div className={styles.run}>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={automatic}
                onChange={(e) => setAuto(e.target.checked)}
              />
              {t("optimiser.auto")}
            </label>
            {/* One button for both, so that it keeps the focus. */}
            <button
              // Enter in a field presses the submit button, and must not stop it.
              type={running ? "button" : "submit"}
              className={running ? undefined : styles.primary}
              disabled={!catalogue || !isReady(form)}
              onClick={(e) => {
                if (!running) return;
                // It is a submit button again before the click is done.
                e.preventDefault();
                stop();
              }}
            >
              {t(running ? "stop" : "optimiser.run")}
            </button>
          </div>
        </form>

        <section
          ref={results}
          aria-labelledby="optimiser-designs"
          // It scrolls by itself, so the keyboard has to get to it.
          tabIndex={0}
          className={styles.results}
        >
          <h2 id="optimiser-designs">
            {t("optimiser.designs")}
            {running && <span role="status">{t("optimiser.running")}</span>}
          </h2>
          {error && (
            <p role="alert" className={styles.error}>
              {message === `optimiser.error.${error.kind}`
                ? `${t("optimiser.error")}: ${error.message}`
                : message}
            </p>
          )}
          {!outcome && !running && !error && <p>{t("optimiser.empty")}</p>}
          {/* What no longer fits stays in sight, so that nothing jumps while typing. */}
          <div inert={stale}>
            {outcome && (
              <OptimiserResults
                list={list}
                outcome={outcome}
                form={form}
                onApply={() => ref.current?.focus({ preventScroll: true })}
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
