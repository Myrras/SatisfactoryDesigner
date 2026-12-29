import { useViewportStore, ViewportPortal } from "@xyflow/react";

import { useT } from "../lib/i18n";
import { toView } from "../lib/view";
import { useShareStore } from "../state/shareStore";
import styles from "./FriendPointer.module.css";

/** The mouse of the friend, while it is on this canvas. */
export default function FriendPointer({
  level,
  spread,
}: {
  level: string | null;
  /** Of the canvas, see `lib/view`. */
  spread: number;
}) {
  const t = useT();
  const friend = useShareStore((s) => s.friend);
  const zoom = useViewportStore((s) => s.transform[2]);
  if (!friend?.at || friend.level !== level) return null;
  const { x, y } = toView(friend.at, spread);
  return (
    <ViewportPortal>
      <div
        className={styles.pointer}
        data-editing
        style={{ translate: `${x}px ${y}px`, scale: 1 / zoom }}
      >
        <svg viewBox="0 0 16 20" width="16" height="20" aria-hidden="true">
          <path d="M1 1v15l4.2-3.6 2.6 6 2.6-1.1-2.6-5.9 5.7-.5z" />
        </svg>
        <span>{t("friend")}</span>
      </div>
    </ViewportPortal>
  );
}
