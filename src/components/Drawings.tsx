import { useReactFlow, useViewportStore, ViewportPortal } from "@xyflow/react";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import { toPlan, toView } from "../lib/view";
import type { Point } from "../plan/types";
import { useDrawStore, type Stroke } from "../state/drawStore";
import { usePlayers } from "../state/shareStore";
import styles from "./Drawings.module.css";

/** In pixels on the screen, between two points of a line. */
const STEP = 3;
/** Longer lines go on as a new one, so that no message gets too large. */
const MAX_POINTS = 1000;

/** What goes to the canvas and what is on it, unless one draws. */
const PRESSES = [
  "mousedown",
  "touchstart",
  "click",
  "dblclick",
  "contextmenu",
] as const;

const rounded = (v: number) => Math.round(v * 10) / 10;

const Line = memo(function Line({
  stroke,
  spread,
}: {
  stroke: Stroke;
  spread: number;
}) {
  const { points } = stroke;
  const places: string[] = [];
  for (let i = 0; i < points.length; i += 2) {
    const { x, y } = toView({ x: points[i], y: points[i + 1] }, spread);
    places.push(`${x},${y}`);
  }
  // Without the `h0` a single point would not show.
  const d = `M${places.join(" ")}h0`;
  return (
    <>
      <path className={styles.edge} d={d} />
      <path className={styles.line} d={d} />
    </>
  );
});

/** What both players drew on this canvas, and drawing with the left button. */
export default function Drawings({
  level,
  spread,
}: {
  level: string | null;
  /** Of the canvas, see `lib/view`. */
  spread: number;
}) {
  const { drawing, own, friend } = useDrawStore();
  const players = usePlayers();
  const zoom = useViewportStore((s) => s.transform[2]);
  const [sheet, setSheet] = useState<SVGSVGElement | null>(null);
  const { screenToFlowPosition } = useReactFlow();
  /** Not to break off a line when a friend's change moves places apart. */
  const spreadNow = useRef(spread);
  useLayoutEffect(() => void (spreadNow.current = spread), [spread]);

  /*
   * On the window, before React Flow and the canvas get to see a press. So
   * neither needs to know about drawing, and closing popups still works.
   */
  useEffect(() => {
    const canvas = sheet?.closest(".react-flow");
    if (!drawing || !canvas) return;
    const { draw } = useDrawStore.getState();
    let pen: { id: string; pointer: number; last: Point; count: number } | null;
    pen = null;
    const add = (spots: Point[]) => {
      // What was taken back while it is drawn does not come back.
      const { own } = useDrawStore.getState();
      if (pen!.count && !own.some((s) => s.id === pen!.id)) {
        pen = { ...pen!, id: crypto.randomUUID(), count: 0 };
      }
      const points = spots.flatMap((spot) => {
        const { x, y } = toPlan(screenToFlowPosition(spot), spreadNow.current);
        return [rounded(x), rounded(y)];
      });
      draw({ id: pen!.id, level, points });
      pen!.count += spots.length;
    };
    const ours = (e: Event) => canvas.contains(e.target as Node);

    const onDown = (e: PointerEvent) => {
      if (!ours(e)) return;
      e.stopPropagation();
      if (e.button || !e.isPrimary) return;
      canvas.setPointerCapture?.(e.pointerId);
      // The press that is held back would have done this.
      (document.activeElement as HTMLElement | null)?.blur();
      const last = { x: e.clientX, y: e.clientY };
      const id = crypto.randomUUID();
      pen = { id, pointer: e.pointerId, last, count: 0 };
      add([last]);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pen?.pointer) return;
      if (!(e.buttons & 1)) return void (pen = null);
      const spots: Point[] = [];
      const between = e.getCoalescedEvents?.() ?? [];
      for (const { clientX: x, clientY: y } of between.length ? between : [e]) {
        if (Math.hypot(x - pen.last.x, y - pen.last.y) < STEP) continue;
        spots.push((pen.last = { x, y }));
      }
      if (!spots.length) return;
      add(spots);
      if (pen.count < MAX_POINTS) return;
      pen = { ...pen, id: crypto.randomUUID(), count: 0 };
      add([pen.last]);
    };
    const onEnd = (e: PointerEvent) => {
      if (e.pointerId === pen?.pointer) pen = null;
    };
    const onPress = (e: Event) => {
      if (!ours(e)) return;
      e.stopPropagation();
      // Else the browser starts to drag an icon, or shows its own menu.
      if (e.type !== "touchstart") e.preventDefault();
    };

    const listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    window.addEventListener("pointerdown", onDown, options);
    window.addEventListener("pointermove", onMove, options);
    window.addEventListener("pointerup", onEnd, options);
    window.addEventListener("pointercancel", onEnd, options);
    for (const press of PRESSES) {
      window.addEventListener(press, onPress, options);
    }
    canvas.toggleAttribute("data-drawing", true);
    return () => {
      listening.abort();
      canvas.toggleAttribute("data-drawing", false);
    };
  }, [drawing, sheet, level, screenToFlowPosition]);

  // As thick as on paper, but from far away it still shows.
  const pen = { "--pen": `${Math.max(5, 3 / zoom)}px` } as CSSProperties;
  return (
    <ViewportPortal>
      {([friend, own] as const).map((strokes, mine) => (
        <svg
          key={mine}
          ref={mine ? setSheet : undefined}
          className={styles.drawings}
          data-editing
          data-player={mine ? players.me : players.friend}
          style={pen}
          aria-hidden="true"
        >
          {strokes
            .filter((s) => s.level === level)
            .map((s) => (
              <Line key={s.id} stroke={s} spread={spread} />
            ))}
        </svg>
      ))}
    </ViewportPortal>
  );
}
