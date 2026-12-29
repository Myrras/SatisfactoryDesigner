import { convertFileSrc } from "@tauri-apps/api/core";
import { ViewportPortal } from "@xyflow/react";

import { MAP, SCALE, toView } from "../lib/view";
import styles from "./WorldMap.module.css";

/** The map of the game, at a fixed place on the plan. Not in a picture. */
export default function WorldMap({
  iconDir,
  spread,
}: {
  iconDir: string;
  /** Of the canvas, see `lib/view`. */
  spread: number;
}) {
  const { x, y } = toView(MAP, spread);
  const side = MAP.side * SCALE * spread;
  return (
    <ViewportPortal>
      <img
        className={styles.map}
        data-editing
        src={convertFileSrc(`${iconDir}World_Map.webp`)}
        alt=""
        style={{ left: x, top: y, width: side, height: side }}
      />
    </ViewportPortal>
  );
}
