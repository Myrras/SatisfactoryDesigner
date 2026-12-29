import { useT } from "../lib/i18n";
import styles from "./Breadcrumb.module.css";

/** The way from the whole factory to the opened outpost. */
export default function Breadcrumb({
  titles,
  onOpen,
}: {
  titles: string[];
  /** With how many outposts deep to go to. */
  onOpen: (depth: number) => void;
}) {
  const t = useT();
  const names = [t("factory"), ...titles.map((title) => title || t("Outpost"))];
  return (
    <nav aria-label={t("path")} className={styles.path}>
      <ol>
        {names.map((name, depth) => (
          <li key={depth}>
            {depth < titles.length ? (
              <button
                type="button"
                className="ghost"
                onClick={() => onOpen(depth)}
              >
                {name}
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
