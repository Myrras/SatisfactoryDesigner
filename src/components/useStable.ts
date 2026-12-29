import { useRef } from "react";

/**
 * Gives an item of the last render again while it says the same, so that
 * React Flow and `memo` skip it: moving one machine must not draw all others.
 * Functions are not compared: they may only depend on the `id` and on what
 * never changes, as the game data.
 */
export function useStable<T extends { id: string }>(items: T[]): T[] {
  const known = useRef(new Map<string, { text: string; item: T }>()).current;
  const ids = new Set(items.map((item) => item.id));
  for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
  return items.map((item) => {
    const text = JSON.stringify(item);
    const last = known.get(item.id);
    if (last?.text === text) return last.item;
    known.set(item.id, { text, item });
    return item;
  });
}
