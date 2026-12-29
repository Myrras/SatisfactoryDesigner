import { expect, test } from "vitest";

import { around, roomFor } from "./room";

const at = { x: 0, y: 0 };

test("puts a label in the closest free place", () => {
  expect(roomFor(at, 100, 40, [], 10)).toEqual(at);
  // Just past what is there, on the side where that is closest.
  const wide = around(at, 300, 40);
  expect(roomFor(at, 100, 40, [wide], 10)).toEqual({ x: 0, y: -40 });
  const above = around({ x: 0, y: -60 }, 300, 60);
  expect(roomFor(at, 100, 40, [wide, above], 10)).toEqual({ x: 0, y: 40 });
});

test("goes above everything if there is no room near", () => {
  const full = around(at, 5000, 5000);
  expect(roomFor(at, 100, 40, [full], 10)).toEqual({ x: 0, y: -2520 });
});
