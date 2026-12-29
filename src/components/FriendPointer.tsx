import {
  useInternalNode,
  useViewportStore,
  ViewportPortal,
} from "@xyflow/react";
import { useMemo } from "react";

import { useT } from "../lib/i18n";
import { toView } from "../lib/view";
import { outpostsTo } from "../plan/operations";
import { usePlanStore } from "../state/planStore";
import { usePlayers, useShareStore } from "../state/shareStore";
import styles from "./FriendPointer.module.css";

/**
 * The mouse of the friend: where it is on this canvas, or on the outpost here
 * that the friend is inside of, however deep.
 */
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
  const player = usePlayers().friend;
  const nodes = usePlanStore((s) => s.plan.nodes);
  const zoom = useViewportStore((s) => s.transform[2]);
  const inside = friend?.level ?? null;
  const outpost = useMemo(
    () => outpostsTo(nodes, inside)?.find((n) => n.parent === level),
    [nodes, inside, level],
  );
  const node = useInternalNode(outpost?.id ?? "");
  const here = friend?.at && inside === level && toView(friend.at, spread);
  if (!here && !node) return null;

  const corner = node?.internals.positionAbsolute ?? { x: 0, y: 0 };
  const { width = 0, height = 0 } = node?.measured ?? {};
  const { x, y } = here || {
    x: corner.x + width * 0.85,
    y: corner.y + height * 0.8,
  };
  return (
    <ViewportPortal>
      {node && (
        <div
          className={styles.inside}
          data-editing
          data-player={player}
          style={{
            translate: `${corner.x}px ${corner.y}px`,
            width,
            height,
            outlineWidth: Math.max(4, 3 / zoom),
          }}
        />
      )}
      <div
        className={styles.pointer}
        data-player={player}
        data-editing
        style={{ translate: `${x}px ${y}px`, scale: 1 / zoom }}
      >
        <svg viewBox="0 0 16 20" width="16" height="20" aria-hidden="true">
          <path d="M1 1v15l4.2-3.6 2.6 6 2.6-1.1-2.6-5.9 5.7-.5z" />
        </svg>
        <span>{t(here ? "friend" : "friendInside")}</span>
      </div>
    </ViewportPortal>
  );
}
