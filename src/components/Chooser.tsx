import type { CSSProperties } from "react";

import type { Recipe, RecipeList as Data } from "../ipc/types";
import { useT } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { SPECIALS, type SpecialType } from "../plan/operations";
import RecipeList from "./RecipeList";
import { useDismiss } from "./useDismiss";
import styles from "./Chooser.module.css";

export default function Chooser({
  at,
  iconDir,
  recipes,
  specials,
  onRecipe,
  onSpecial,
  onClose,
}: Pick<Data, "iconDir" | "recipes"> & {
  /** Where to open, relative to the canvas. */
  at: { x: number; y: number };
  specials: SpecialType[];
  onRecipe: (recipe: Recipe) => void;
  onSpecial: (type: SpecialType) => void;
  onClose: () => void;
}) {
  const ref = useDismiss<HTMLDivElement>(onClose);
  const t = useT();
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={t("addMachine")}
      className={styles.chooser}
      style={{ "--x": `${at.x}px`, "--y": `${at.y}px` } as CSSProperties}
    >
      <ul className={styles.specials} aria-label={t("specialNodes")}>
        {specials.map((type) => (
          <li key={type}>
            <button
              type="button"
              className="ghost"
              title={SPECIALS[type].help && t(SPECIALS[type].help)}
              onClick={() => onSpecial(type)}
            >
              <img src={iconSrc(iconDir, SPECIALS[type].icon)} alt="" />
              {t(SPECIALS[type].label)}
            </button>
          </li>
        ))}
      </ul>
      <RecipeList iconDir={iconDir} recipes={recipes} onChoose={onRecipe} />
    </div>
  );
}
