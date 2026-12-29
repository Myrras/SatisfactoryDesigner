import { useState } from "react";

import type { RecipeList } from "../ipc/types";
import { useT } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import type { Recipes } from "../plan/operations";
import { LEVELS, type Problem } from "../plan/problems";
import { usePlanStore } from "../state/planStore";
import type { Spot } from "./BuildPanel";
import { describe } from "./describe";
import { explain, TITLES } from "./explain";
import Glyph from "./Glyph";
import styles from "./SidePanel.module.css";
import { useNoNumbers } from "./useNoNumbers";

/** With no more than this all of them show at once. */
const FEW = 6;

/** All that is wrong in the factory, also in the outposts. */
export default function ProblemPanel({
  iconDir,
  recipes,
  problems,
  onShow,
  onClose,
}: Pick<RecipeList, "iconDir"> & {
  recipes: Recipes;
  problems: Problem[];
  onShow: (spot: Spot) => void;
  onClose: () => void;
}) {
  const t = useT();
  const plan = usePlanStore((s) => s.plan);
  const noNumbers = useNoNumbers();
  /** The groups that are not as they start. */
  const [turned, setTurned] = useState<ReadonlySet<string>>(new Set());
  const byId = new Map(plan.nodes.map((n) => [n.id, n]));
  const nameOf = (id: string) => {
    const node = byId.get(id)!;
    return node.title || describe(node, recipes, t).name;
  };
  const kinds = [...new Set(problems.map((p) => p.kind))];
  return (
    <aside className={styles.panel} aria-label={t("problems")}>
      <header>
        <Glyph name="alert" />
        <h2>{t("problems")}</h2>
        <button type="button" onClick={onClose}>
          {t("close")}
        </button>
      </header>
      <div className={styles.body}>
        {noNumbers && <p>{noNumbers}</p>}
        {!noNumbers && !problems.length && <p>{t("noProblems")}</p>}
        <ul>
          {kinds.map((kind) => {
            const some = problems.filter((p) => p.kind === kind);
            const texts = some.map((p) => explain(p, plan, recipes, t));
            /** The one for all of them, to say it once. */
            const same =
              some.length > 1 && new Set(texts).size === 1 && texts[0];
            const shown = turned.has(kind) !== problems.length <= FEW;
            return (
              <li key={kind}>
                <button
                  type="button"
                  className={`ghost ${styles.group}`}
                  aria-expanded={shown}
                  onClick={() => {
                    const next = new Set(turned);
                    if (!next.delete(kind)) next.add(kind);
                    setTurned(next);
                  }}
                >
                  <Glyph name="chevron" />
                  <span className={styles.dot} data-level={LEVELS[kind]}>
                    <Glyph name={LEVELS[kind] === "info" ? "info" : "alert"} />
                  </span>
                  <span>{t(TITLES[kind])}</span>
                  <b>{some.length}</b>
                </button>
                {shown && same && <p className={styles.help}>{same}</p>}
                {shown && (
                  <ul className={styles.entries}>
                    {some.map((problem, i) => {
                      const node = byId.get(problem.nodes[0])!;
                      const more = problem.nodes.length - 1;
                      return (
                        <li key={i}>
                          <button
                            type="button"
                            className="ghost"
                            title={t("showOnCanvas")}
                            onClick={() =>
                              onShow(
                                kind === "wrongPart" && problem.connections[0]
                                  ? { connection: problem.connections[0] }
                                  : { node: node.id },
                              )
                            }
                          >
                            <img
                              src={iconSrc(
                                iconDir,
                                describe(node, recipes, t).icon,
                              )}
                              alt=""
                            />
                            <span>
                              {nameOf(node.id)}
                              {more > 0 && ` +${more}`}
                              {node.parent !== null && (
                                <small>{nameOf(node.parent)}</small>
                              )}
                              {!same && <small>{texts[i]}</small>}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
