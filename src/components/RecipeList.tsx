import { useState } from "react";

import type { PartRate, Recipe, RecipeList as Data } from "../ipc/types";
import { formatAmount } from "../lib/amount";
import { useT } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import styles from "./RecipeList.module.css";

/** Searchable recipe list of the recipe chooser. */
export default function RecipeList({
  iconDir,
  recipes,
  onChoose,
}: Pick<Data, "iconDir" | "recipes"> & { onChoose: (recipe: Recipe) => void }) {
  const [query, setQuery] = useState("");
  const t = useT();
  const needle = query.trim().toLowerCase();
  // By the English name too, which is what the wiki and most guides use.
  const matches = (name: string) =>
    [name, t(name)].some((text) => text.toLowerCase().includes(needle));
  const shown = recipes.filter((r) =>
    [r.name, r.machine, ...[...r.inputs, ...r.outputs].map((p) => p.part)].some(
      matches,
    ),
  );

  const icon = (name: string) => (
    <img
      className={styles.icon}
      src={iconSrc(iconDir, name)}
      alt=""
      loading="lazy"
    />
  );

  const rates = (label: string, parts: PartRate[]) => (
    <ul className={styles.rates} aria-label={label}>
      {parts.map((p) => (
        <li key={p.part}>
          {icon(p.part)}
          {formatAmount(p.perMinute)}
          {t("perMinute.short")} {t(p.part)}
        </li>
      ))}
    </ul>
  );

  return (
    <section className={styles.chooser}>
      <input
        autoFocus
        type="search"
        aria-label={t("searchRecipes")}
        placeholder={t("searchPlaceholder")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className={styles.list}>
        {shown.map((r) => (
          <li key={r.name} className={styles.recipe}>
            <div className={styles.title}>
              {icon(r.machineIcon)}
              <div>
                <button
                  type="button"
                  className={styles.pick}
                  onClick={() => onChoose(r)}
                >
                  {t(r.name)}
                </button>
                {r.alternate && (
                  <span className={styles.alternate}>
                    {t("recipe.alternate")}
                  </span>
                )}
                <div className={styles.machine}>{t(r.machine)}</div>
              </div>
            </div>
            {rates(t("inputs"), r.inputs)}
            <span aria-hidden="true" className={styles.arrow}>
              →
            </span>
            {rates(t("outputs"), r.outputs)}
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p>{t("noRecipes")}</p>}
    </section>
  );
}
