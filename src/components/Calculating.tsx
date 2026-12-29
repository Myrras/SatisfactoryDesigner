import { useT } from "../lib/i18n";
import { stopCalculation } from "../state/calculation";
import { usePlanStore } from "../state/planStore";
import styles from "./Calculating.module.css";
import { useNoNumbers } from "./useNoNumbers";

/** Shown while a calculation takes long. */
export default function Calculating() {
  const slow = usePlanStore((s) => s.slow);
  const t = useT();
  const noNumbers = useNoNumbers();
  return (
    // Always there, so that a screen reader notices the text.
    <div role="status">
      {!slow && noNumbers && <div className={styles.box}>{noNumbers}</div>}
      {slow && (
        <div className={styles.box}>
          {t("calculating")}
          <button type="button" onClick={stopCalculation}>
            {t("stop")}
          </button>
        </div>
      )}
    </div>
  );
}
