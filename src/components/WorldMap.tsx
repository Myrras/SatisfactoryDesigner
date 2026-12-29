import { convertFileSrc } from "@tauri-apps/api/core";
import { ViewportPortal } from "@xyflow/react";

import { useT } from "../lib/i18n";
import { MAP, REALISTIC_MAP, SCALE, toView } from "../lib/view";
import { useFileStore } from "../state/fileStore";
import { useSettingsStore } from "../state/settingsStore";
import styles from "./WorldMap.module.css";

/** A map of the game, at a fixed place on the plan. Not in a picture. */
export default function WorldMap({
  iconDir,
  spread,
}: {
  iconDir: string;
  /** Of the canvas, see `lib/view`. */
  spread: number;
}) {
  const t = useT();
  const realistic = useSettingsStore((s) => s.settings.realisticMap);
  const openMapMaker = useFileStore((s) => s.openMapMaker);
  const map = realistic ? REALISTIC_MAP : MAP;
  const file = realistic ? "World_Map_Realistic" : "World_Map";
  const { x, y } = toView(map, spread);
  const side = map.side * SCALE * spread;
  return (
    <>
      <ViewportPortal>
        <img
          className={styles.map}
          data-editing
          src={convertFileSrc(`${iconDir}${file}.webp`)}
          alt=""
          style={{ left: x, top: y, width: side, height: side }}
        />
      </ViewportPortal>
      {/* Its maker asks for this wherever the map shows. */}
      {realistic && (
        <button
          type="button"
          className={styles.credit}
          onClick={() => void openMapMaker()}
        >
          {t("worldMap.credit")}
        </button>
      )}
    </>
  );
}
