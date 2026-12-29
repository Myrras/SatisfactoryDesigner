import type { Node, NodeProps } from "@xyflow/react";

import { useT } from "../lib/i18n";
import type { Side } from "../plan/operations";
import { usePlanStore } from "../state/planStore";
import Ports, { type PortData } from "./Ports";
import styles from "./PortPanel.module.css";

export type Panel = Node<
  { iconDir: string; side: Side; ports: PortData[]; onAdd: () => void },
  "panel"
>;

/** The inputs or outputs of the opened outpost, seen from inside. */
export default function PortPanel({ id, data }: NodeProps<Panel>) {
  const t = useT();
  const building = usePlanStore((s) => s.building);
  const { iconDir, side, ports, onAdd } = data;
  const label = t(side === "in" ? "addInput" : "addOutput");
  return (
    <div className={styles.panel} data-side={side}>
      <button
        type="button"
        className={styles.add}
        // A connection dropped here makes a port too, see `Canvas`.
        data-add-port={side}
        aria-label={label}
        title={label}
        disabled={building}
        onClick={onAdd}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="10" cy="10" r="9" />
          <path d="M10 5v10M5 10h10" />
        </svg>
      </button>
      <Ports node={id} iconDir={iconDir} side={side} ports={ports} inside />
    </div>
  );
}
