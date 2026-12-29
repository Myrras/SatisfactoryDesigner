import { expect, test } from "vitest";

import { nearest, shifted } from "./usePortSort";

test("a held port goes to the nearest place, and the ones between give way", () => {
  const places = [30, 78, 126, 174];
  expect([-50, 53, 55, 130, 400].map((y) => nearest(places, y))).toEqual([
    0, 0, 1, 2, 3,
  ]);
  const others = (from: number, to: number) =>
    places.map((_, i) => shifted(i, from, to)).filter((_, i) => i !== from);
  expect(others(0, 2)).toEqual([0, 1, 3]);
  expect(others(3, 1)).toEqual([0, 2, 3]);
  expect(others(2, 2)).toEqual([0, 1, 3]);
});
