/**
 * What the two players draw over the plan to show each other something. It is
 * in no file, and undoing it has nothing to do with the steps of the plan.
 */

import { create } from "zustand";

export interface Stroke {
  id: string;
  /** The outpost it is in, `null` for the top level. */
  level: string | null;
  /** On the plan: x and y in turn. */
  points: number[];
}

/** For each of the two. Past these, the oldest strokes make way. */
export const MAX_STROKES = 200;
const MAX_POINTS = 20_000;
/** Further out than any plan. */
const MAX_PLACE = 1e6;
/** Of an outpost, as in `plan/shared`. */
const MAX_TEXT = 1000;

interface DrawState {
  /** The mouse draws, instead of selecting and moving. */
  drawing: boolean;
  own: Stroke[];
  friend: Stroke[];
  /** Begin a stroke of one's own, or go on with it. */
  draw: (part: Stroke) => void;
  /** Take back the last one on this level. */
  undo: (level: string | null) => void;
  clear: (level: string | null) => void;
}

/** With a new stroke, or more of one that is there. */
export function extend(strokes: Stroke[], part: Stroke): Stroke[] {
  const old = strokes.find((s) => s.id === part.id);
  const next = old
    ? strokes.map((s) =>
        s === old ? { ...s, points: [...s.points, ...part.points] } : s,
      )
    : [...strokes, part];
  let numbers = next.reduce((sum, s) => sum + s.points.length, 0);
  let from = 0;
  while (next.length - from > MAX_STROKES || numbers > MAX_POINTS * 2) {
    numbers -= next[from++].points.length;
  }
  return next.slice(from);
}

export const isText = (v: unknown): v is string =>
  typeof v === "string" && v.length <= MAX_TEXT;

export const isPlace = (v: unknown): v is number =>
  typeof v === "number" && Math.abs(v) <= MAX_PLACE;

/** A piece of a stroke as the friend sent it, `null` if it is none. */
export function readStroke(sent: Partial<Stroke>): Stroke | null {
  const { id, level, points } = sent;
  const known = isText(id) && (level === null || isText(level));
  if (!known || !Array.isArray(points)) return null;
  if (!points.length || points.length % 2 || !points.every(isPlace))
    return null;
  return { id, level, points };
}

export const useDrawStore = create<DrawState>((set) => ({
  drawing: false,
  own: [],
  friend: [],
  draw: (part) => set(({ own }) => ({ own: extend(own, part) })),
  undo: (level) =>
    set(({ own }) => {
      const [last] = own.filter((s) => s.level === level).slice(-1);
      return { own: own.filter((s) => s !== last) };
    }),
  clear: (level) =>
    set(({ own }) => ({ own: own.filter((s) => s.level !== level) })),
}));
