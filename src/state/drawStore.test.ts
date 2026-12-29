import { expect, test } from "vitest";

import { extend, MAX_STROKES, type Stroke } from "./drawStore";

const stroke = (id: string, numbers = 2): Stroke => ({
  id,
  level: null,
  points: Array<number>(numbers).fill(0),
});

test("the oldest strokes make way for new ones", () => {
  let strokes: Stroke[] = [];
  for (let i = 0; i <= MAX_STROKES; i++) {
    strokes = extend(strokes, stroke(`${i}`));
  }
  expect(strokes).toHaveLength(MAX_STROKES);
  expect(strokes[0].id).toBe("1");

  strokes = extend(strokes, stroke("long", 39_990));
  expect(strokes.map((s) => s.id)).toEqual([
    "196",
    "197",
    "198",
    "199",
    "200",
    "long",
  ]);
  // One that never ends goes as a whole.
  expect(extend(strokes, stroke("long", 20))).toEqual([]);
});
