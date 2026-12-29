import { memo, type CSSProperties } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  useViewportStore,
  type Edge,
  type EdgeProps,
  type Transform,
} from "@xyflow/react";

import { approximate } from "../lib/amount";
import { useT } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { isPale, materialColor } from "../lib/materials";
import {
  curvePath,
  halfway,
  linePath,
  LOOP,
  route2d,
  routeDirect,
} from "../lib/route";
import { lineFor } from "../plan/build";
import { SCALE, toPlan, toView } from "../lib/view";
import type { Point } from "../plan/types";
import { factorySize, useSettingsStore } from "../state/settingsStore";
import AmountText from "./AmountText";
import { describeLine } from "./describe";
import Glyph from "./Glyph";
import styles from "./PartEdge.module.css";

export type PartEdgeType = Edge<
  {
    iconDir: string;
    part: string;
    amount?: string | null;
    /** Why there is no such number, or what is wrong with it. */
    reason?: string;
    waypoints: Point[];
    /** Of the canvas, see `lib/view`. */
    spread: number;
    /** A machine at one of its ends is selected. */
    selected: boolean;
    /** It does not fit the recipe at one of its ends. */
    misfit: boolean;
    /** In build mode. */
    built?: boolean;
    /** It goes through a pipe. */
    fluid: boolean;
    /** A list led to it. */
    highlighted: boolean;
    /** There are very many connections on this canvas. */
    crowded: boolean;
  },
  "part"
>;

/** Below this zoom the moving dashes are too small, or too many, to draw. */
const FLOW_ZOOM = { normal: 0.35, crowded: 0.7 };

/** Seconds a dash takes to the place of the next: less for a higher rate. */
const pace = (amount: string | null | undefined) =>
  amount ? Math.min(4, Math.max(0.3, 8 / Math.sqrt(approximate(amount)))) : 4;

interface Screen {
  transform: Transform;
  width: number;
  height: number;
}

/** Whether any of these points, or what is between them, can be on screen. */
const onScreen =
  (points: Point[], from: number) =>
  ({ transform: [x, y, zoom], width, height }: Screen) => {
    const xs = points.map((p) => p.x * zoom + x);
    const ys = points.map((p) => p.y * zoom + y);
    return (
      zoom >= from &&
      Math.max(...xs) > 0 &&
      Math.min(...xs) < width &&
      Math.max(...ys) > 0 &&
      Math.min(...ys) < height
    );
  };

/** The line, and the spot halfway where the label of a bare one goes. */
function useLine(
  props: EdgeProps<PartEdgeType>,
  source: Point,
  target: Point,
): { path: string; middle: Point } {
  const style = useSettingsStore((s) => s.settings.connectionStyle);
  const waypoints = props.data?.waypoints ?? [];
  const self = props.source === props.target;
  // The way around machines grows along with them, not with their places.
  const size = useSettingsStore((s) => factorySize(s.settings));

  if (style !== "curves") {
    const route = style === "2d" ? route2d : routeDirect;
    const points = route(
      toPlan(source, size),
      toPlan(target, size),
      waypoints.map((p) => toPlan(p, size)),
      self,
    ).map((p) => toView(p, size));
    return { path: linePath(points), middle: halfway(points) };
  }
  const [path, x, y] = getBezierPath(props);
  if (waypoints.length) {
    const curve = curvePath(source, target, waypoints);
    return { path: curve, middle: { x, y } };
  }
  if (!self) return { path, middle: { x, y } };
  // A machine feeding itself would draw a line straight behind it: loop below.
  const middle = {
    x: (source.x + target.x) / 2,
    y: Math.max(source.y, target.y) + LOOP * SCALE * size,
  };
  return {
    path:
      `M ${source.x},${source.y} ` +
      `C ${source.x + 100},${source.y} ${source.x + 100},${middle.y} ${middle.x},${middle.y} ` +
      `S ${target.x - 100},${target.y} ${target.x},${target.y}`,
    middle,
  };
}

function PartEdge(props: EdgeProps<PartEdgeType>) {
  const t = useT();
  const { id, sourceX, sourceY, targetX, targetY, data } = props;
  const source = { x: sourceX, y: sourceY };
  const target = { x: targetX, y: targetY };
  const { path, middle } = useLine(props, source, target);
  const flowing = useViewportStore(
    onScreen(
      [source, middle, ...(data?.waypoints ?? []), target],
      data?.crowded ? FLOW_ZOOM.crowded : FLOW_ZOOM.normal,
    ),
  );
  if (!data) return null;

  const { waypoints, selected, amount, built, misfit, spread } = data;
  const color = materialColor(data.part);
  const need = built === undefined ? null : lineFor(amount, data.fluid);
  const line = need && describeLine(need, t);
  // The middle waypoint carries the label, the others are small handles.
  const labelled = Math.floor((waypoints.length - 1) / 2);
  /** What the canvas needs to know of what is pressed, on the plan. */
  const grip = (at: Point, index?: number) => ({
    "data-connection": id,
    "data-waypoint": index,
    "data-spot": JSON.stringify({
      at: toPlan(at, spread),
      source: toPlan(source, spread),
      target: toPlan(target, spread),
    }),
    style: {
      transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)`,
      borderColor: color,
    },
  });

  return (
    <>
      <BaseEdge path={path} className={built ? styles.casing : undefined} />
      <path
        d={path}
        className={styles.line}
        data-built={built || undefined}
        data-misfit={misfit || undefined}
        style={{ stroke: color }}
      />
      {flowing && amount !== "0" && !built && !misfit && (
        <path
          d={path}
          className={styles.flow}
          data-editing
          data-dark={isPale(color) || undefined}
          style={{ animationDuration: `${pace(amount)}s` }}
        />
      )}
      <EdgeLabelRenderer>
        {/* Hovering any part of it shows all its handles. */}
        <div className={styles.route}>
          <div
            className={`nopan ${styles.label}`}
            data-built={built || undefined}
            data-highlight={data.highlighted || undefined}
            data-misfit={misfit || undefined}
            // Only build mode does something with a click on it.
            {...(built !== undefined && {
              role: "checkbox",
              "aria-checked": built,
              "aria-label": [
                `${t("number.line")} ${t(data.part || "anyPart")}`,
                line?.full,
              ]
                .filter(Boolean)
                .join(": "),
              title: line?.full,
              "data-line": true,
              tabIndex: 0,
            })}
            {...(waypoints.length
              ? grip(waypoints[labelled], labelled)
              : grip(middle))}
          >
            <img
              src={iconSrc(data.iconDir, data.part)}
              alt={`${t("number.line")} ${t(data.part || "anyPart")}`}
              title={t(data.part || "anyPart")}
              draggable={false}
            />
            {line && (
              <b
                className={styles.mark}
                style={{ "--chars": line.short.length } as CSSProperties}
              >
                {line.short}
              </b>
            )}
            {amount !== undefined && (
              <span
                className={styles.rate}
                data-unit={t(
                  line && data.fluid ? "cubicPerMinute" : "perMinute.short",
                )}
              >
                <AmountText
                  amount={amount}
                  place="connection"
                  reason={data.reason}
                  honest={!!line}
                />
              </span>
            )}
            {built !== undefined && (
              <span className={styles.check} data-editing>
                {built && <Glyph name="tick" />}
              </span>
            )}
          </div>
          {waypoints.map(
            (point, i) =>
              i !== labelled && (
                <div
                  key={i}
                  className={`nopan ${styles.point} ${selected ? styles.shown : ""}`}
                  data-editing
                  {...grip(point, i)}
                />
              ),
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

export default memo(PartEdge);
