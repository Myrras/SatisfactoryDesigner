import { useT } from "../lib/i18n";
import { outpostsTo } from "../plan/operations";
import { usePlanStore } from "../state/planStore";
import { usePlayers, useShareStore } from "../state/shareStore";
import styles from "./Breadcrumb.module.css";

/** The way from the whole factory to the opened outpost. */
export default function Breadcrumb({
  level,
  titles,
  onOpen,
}: {
  level: string;
  titles: string[];
  /** With how many outposts deep to go to. */
  onOpen: (depth: number) => void;
}) {
  const t = useT();
  const names = [t("factory"), ...titles.map((title) => title || t("Outpost"))];
  const player = usePlayers().friend;
  const inside = useShareStore((s) => s.friend?.level);
  /** How deep the friend is on this way: further up, or off it from there. */
  const depth = usePlanStore((s) => {
    const theirs = inside !== undefined && outpostsTo(s.plan.nodes, inside);
    const ours = outpostsTo(s.plan.nodes, level);
    if (!theirs || !ours) return -1;
    return ours.findIndex((n, i) => n !== theirs[i]);
  });
  return (
    <nav aria-label={t("path")} className={styles.path}>
      <ol>
        {names.map((name, i) => (
          <li key={i}>
            {i < titles.length ? (
              <button
                type="button"
                className="ghost"
                title={i === depth ? t("friendThere") : undefined}
                onClick={() => onOpen(i)}
              >
                <span>{name}</span>
                {i === depth && " "}
                {i === depth && <i data-player={player}>{t("friend")}</i>}
              </button>
            ) : (
              <span aria-current="page">{name}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
