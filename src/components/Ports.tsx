import { useEffect, useRef } from "react";
import { Handle, Position, useUpdateNodeInternals } from "@xyflow/react";

import { useT } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { materialColor } from "../lib/materials";
import { portSide, type Side } from "../plan/operations";
import { usePlanStore } from "../state/planStore";
import AmountText from "./AmountText";
import { usePortSort } from "./usePortSort";
import styles from "./Ports.module.css";

export interface PortData {
  /** The port's number; the cells are listed from top to bottom. */
  port: number;
  /** `""` while a special node has no part yet. */
  part: string;
  /** From outside, for an outpost. */
  connected: boolean;
  /** Shown beside an unconnected port; `undefined` before a calculation. */
  amount?: string | null;
  /** Why there is no such number, or what it stands for. */
  reason?: string;
}

/** One chip per port, spread over the height of the node. */
export default function Ports({
  node,
  iconDir,
  side,
  ports,
  inside,
}: {
  /** The React Flow node they are in. */
  node: string;
  iconDir: string;
  side: Side;
  ports: PortData[];
  /** Show the inner faces of an outpost's ports. */
  inside?: true;
}) {
  const t = useT();
  const building = usePlanStore((s) => s.building);
  // Another port can move the handles without resizing the node. Not on mount:
  // React Flow would fit its first view to the one node this measures.
  const updateInternals = useUpdateNodeInternals();
  const layout = ports.map((p) => p.port).join();
  const measured = useRef(layout);
  useEffect(() => {
    if (measured.current === layout) return;
    measured.current = layout;
    updateInternals(node);
  }, [updateInternals, node, layout]);
  const target = portSide({ inside }, side) === "in";

  const name = (part: string) =>
    `${t(side === "in" ? "input" : "output")} ${t(part || "anyPart")}`;

  const { start, look } = usePortSort(
    node,
    ports.map((p) => `${side}:${p.port}`),
  );

  return ports.map((port, i) => {
    const { style, ...sorting } = look(i);
    return (
      <Handle
        key={port.port}
        id={`${side}:${port.port}`}
        type={target ? "target" : "source"}
        position={target ? Position.Left : Position.Right}
        className={`${styles.port} ${port.connected ? "" : styles[side]}`}
        style={{ borderColor: materialColor(port.part), ...style }}
        {...sorting}
        isConnectableStart={!building}
        onMouseDown={(e) => !building && start(e, i)}
        // A click or Enter tells how much goes through, see `Canvas`.
        role="button"
        tabIndex={0}
        aria-label={name(port.part)}
      >
        <img
          className={styles.part}
          src={iconSrc(iconDir, port.part)}
          alt={name(port.part)}
          title={t(port.part || "anyPart")}
          draggable={false}
        />
        {!port.connected && port.amount !== undefined && (
          <span className={styles.amount}>
            <AmountText
              amount={port.amount}
              place="port"
              reason={port.reason}
            />
          </span>
        )}
      </Handle>
    );
  });
}
