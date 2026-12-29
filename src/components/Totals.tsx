import { ViewportPortal } from "@xyflow/react";
import type { CSSProperties } from "react";

import { formatHonest } from "../lib/amount";
import { useT } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { materialColor } from "../lib/materials";
import { around, roomFor, type Rect } from "../lib/room";
import { drawLine } from "../lib/route";
import { boxOf, extentOf, PANEL_BOX, SCALE } from "../lib/view";
import { lineFor, type GroupTotal } from "../plan/build";
import type { Point } from "../plan/types";
import {
  factorySize,
  useSettingsStore,
  waypointSize,
} from "../state/settingsStore";
import { describeLine } from "./describe";
import type { Machine } from "./MachineNode";
import type { PartEdgeType } from "./PartEdge";
import type { Panel } from "./PortPanel";
import type { PortData } from "./Ports";
import styles from "./Totals.module.css";

/** What sticks out of a machine: its check mark, and numbers beside its ports. */
const CHECK = { up: 34, right: 22 };
const BESIDE = 80;

/** At most as many characters as a label makes room for at full size. */
const wide = (text: string, most: number, size: number) =>
  Math.min(text.length, most) * size;

/** In build mode: the belt that all lines of a group come together on. */
export default function Totals({
  totals,
  nodes,
  edges,
  iconDir,
}: {
  totals: GroupTotal[];
  nodes: (Machine | Panel)[];
  edges: PartEdgeType[];
  iconDir: string;
}) {
  const t = useT();
  const settings = useSettingsStore((s) => s.settings);
  const { connectionStyle, iconSize, numbers } = settings;
  const size = factorySize(settings);
  const unit = waypointSize(settings);

  /** The room of each machine and label, as large as it gets from afar. */
  const taken: Rect[] = [];
  /** Where the lines start and end. */
  const spots = new Map<string, Point>();
  for (const { id, type, position, data } of nodes) {
    const sides: Partial<Record<"in" | "out", PortData[]>> =
      type === "panel"
        ? // Its inputs give parts here, so lines go out of them.
          { [data.side === "in" ? "out" : "in"]: data.ports }
        : { in: data.in, out: data.out };
    const { in: into = [], out = [] } = sides;
    const counts = { in: into.length, out: out.length };
    const box =
      type === "panel" ? PANEL_BOX : boxOf("recipe", counts.in, counts.out);
    const extent = extentOf(box, counts, size);
    const [width, height] = [extent.width * SCALE, extent.height * SCALE];
    const beside = (ports: PortData[]) =>
      ports.some((p) => !p.connected && p.amount !== undefined) ? BESIDE : 0;
    taken.push({
      left: position.x - beside(into) * size,
      top: position.y - CHECK.up * size,
      right: position.x + width + Math.max(CHECK.right, beside(out)) * size,
      bottom: position.y + height,
    });
    for (const side of ["in", "out"] as const) {
      // A panel names its handles by its own side.
      const named = type === "panel" ? data.side : side;
      for (const [i, { port }] of (sides[side] ?? []).entries()) {
        spots.set(`${id} ${named}:${port}`, {
          x: position.x + (side === "out" ? width : 0),
          y: position.y + extent.ports[side][i] * SCALE,
        });
      }
    }
  }
  const labels = new Map<string, Point>();
  for (const {
    id,
    source,
    target,
    sourceHandle,
    targetHandle,
    data,
  } of edges) {
    const from = spots.get(`${source} ${sourceHandle}`);
    const to = spots.get(`${target} ${targetHandle}`);
    if (!from || !to || !data) continue;
    const { waypoints, amount, fluid } = data;
    const self = source === target;
    const at = drawLine(connectionStyle, size, from, to, waypoints, self).label;
    const need = lineFor(amount, fluid);
    const text = Math.max(
      wide(need ? describeLine(need, t).short : "", 8.5, 17),
      wide(formatHonest(amount ?? "0", numbers.connection), 20, 7) + 30,
    );
    const icon = 26 * Math.max(1, iconSize / 100);
    labels.set(id, at);
    taken.push(around(at, (text + icon + 50) * unit, 48 * unit));
  }

  const placed = totals.flatMap((total) => {
    const points = total.lines.flatMap((id) => labels.get(id) ?? []);
    const fluid = edges.find((e) => e.id === total.id)?.data?.fluid ?? false;
    const need = lineFor(total.amount, fluid);
    if (!points.length || !need) return [];
    const line = describeLine(need, t);
    const rate = formatHonest(total.amount, numbers.connection);
    const per = t(fluid ? "cubicPerMinute" : "perMinute.short");
    const middle = (axis: "x" | "y") =>
      points.reduce((sum, p) => sum + p[axis], 0) / points.length;
    const text = Math.max(wide(line.short, 8.5, 15), wide(rate + per, 11, 11));
    const width = (text + 78) * unit;
    const height = 64 * unit;
    const at = roomFor(
      { x: middle("x"), y: middle("y") },
      width,
      height,
      taken,
      12 * unit,
    );
    taken.push(around(at, width, height));
    return [{ ...total, at, line, rate, per }];
  });

  return (
    <ViewportPortal>
      {placed.map(({ id, at, part, built, line, rate, per }) => {
        return (
          <div
            key={id}
            className={`nopan ${styles.total}`}
            data-total={id}
            data-built={built || undefined}
            title={`${t("groupTotal")}: ${rate}${per} ${t(part || "anyPart")}\n${line.full}`}
            style={{
              transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`,
              borderColor: materialColor(part),
            }}
          >
            <span className={styles.sum}>Σ</span>
            <img
              src={iconSrc(iconDir, part)}
              alt={t(part || "anyPart")}
              draggable={false}
            />
            <b style={{ "--chars": line.short.length } as CSSProperties}>
              {line.short}
            </b>
            <span
              className={styles.rate}
              style={{ "--chars": rate.length + per.length } as CSSProperties}
            >
              {rate}
              <small>{per}</small>
            </span>
          </div>
        );
      })}
    </ViewportPortal>
  );
}
