import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { useReactFlow, useUpdateNodeInternals } from "@xyflow/react";

import { factorySize, useSettingsStore } from "../state/settingsStore";

/** How far the middle of a port may stray from its side, at size 1. */
const REACH = 34;

interface Sort {
  /** Places in the list: of the port that is held, and where it would go. */
  from: number;
  to: number;
  /** From its own place to the mouse. */
  x: number;
  y: number;
  /** The middle of each place, from top to bottom. */
  places: number[];
}

/** Where a port at `y` goes: the nearest of the places. */
export const nearest = (places: number[], y: number) =>
  places.reduce(
    (best, place, i) =>
      Math.abs(place - y) < Math.abs(places[best] - y) ? i : best,
    0,
  );

/** The place that port `i` gives way to while `from` is held over `to`. */
export function shifted(i: number, from: number, to: number): number {
  if (i > from && i <= to) return i - 1;
  if (i < from && i >= to) return i + 1;
  return i;
}

/**
 * Drag a port along its side to another place. Off the side it is a new
 * connection, which React Flow drags all the while: `data-sorting` on its
 * element hides that one, and names the port to take the place of. Empty is
 * for none, after Escape.
 */
export function usePortSort(node: string, handles: string[]) {
  const [sort, setSort] = useState<Sort | null>(null);
  const { getZoom } = useReactFlow();
  const updateInternals = useUpdateNodeInternals();
  const active = sort !== null;
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  // The lines follow what React Flow measures.
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const measure = () => {
      updateInternals(node);
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => {
      cancelAnimationFrame(frame);
      updateInternals(node);
    };
  }, [active, node, updateInternals]);

  const start = (e: MouseEvent, from: number) => {
    if (e.button !== 0 || handles.length < 2) return;
    const chip = e.currentTarget as HTMLElement;
    const flow = chip.closest(".react-flow")!;
    const chips = handles.map((id) =>
      chip.parentElement!.querySelector(`[data-handleid="${id}"]`)!,
    );
    const zoom = getZoom();
    const places = chips.map((c) => {
      const { top, height } = c.getBoundingClientRect();
      return (top + height / 2) / zoom;
    });
    const { settings } = useSettingsStore.getState();
    const threshold = settings.dragSensitivity;
    const reach = REACH * factorySize(settings);
    // From the side: near the edge of the window React Flow pans the canvas.
    const place = (e: { clientX: number; clientY: number }) => {
      const { left, top } = chip.parentElement!.getBoundingClientRect();
      return [e.clientX - left, e.clientY - top];
    };
    const [x0, y0] = place(e);
    let started = false;
    let cancelled = false;

    const onMove = (e: globalThis.MouseEvent) => {
      const [px, py] = place(e);
      const [dx, dy] = [px - x0, py - y0];
      started ||= Math.hypot(dx, dy) > threshold;
      if (!started || cancelled) return;
      const [x, y] = [dx / zoom, dy / zoom];
      const middle = places[from] + y;
      // A port of another machine can be this close too.
      const onto = (e.target as Element).closest?.(".react-flow__handle");
      const beside =
        Math.abs(x) <= reach &&
        middle >= places[0] - reach &&
        middle <= places[places.length - 1] + reach &&
        (!onto || chip.parentElement!.contains(onto));
      if (beside) {
        const to = nearest(places, middle);
        flow.setAttribute("data-sorting", handles[to]);
        setSort({ from, to, x, y, places });
      } else {
        flow.removeAttribute("data-sorting");
        setSort({ from, to: from, x: 0, y: 0, places });
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !started) return;
      e.stopPropagation();
      cancelled = true;
      flow.setAttribute("data-sorting", "");
      setSort({ from, to: from, x: 0, y: 0, places });
    };
    // React Flow listens on the document: it sees a move after this does, and
    // the release before.
    const end = () => {
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("mouseup", end);
      window.removeEventListener("keydown", onKey, true);
      flow.removeAttribute("data-sorting");
      stop.current = null;
      setSort(null);
    };
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("mouseup", end);
    window.addEventListener("keydown", onKey, true);
    stop.current = end;
  };

  /** How a port shows while one of its side is held. */
  const look = (i: number) => {
    if (!sort) return {};
    const { from, to, x, y, places } = sort;
    const held = i === from && (x !== 0 || y !== 0);
    const by = places[shifted(i, from, to)] - places[i];
    const style: CSSProperties = {
      transform: held ? `translate(${x}px, ${y}px)` : `translateY(${by}px)`,
    };
    return { style, "data-sort": held ? "held" : "aside" };
  };
  return { start, look };
}
