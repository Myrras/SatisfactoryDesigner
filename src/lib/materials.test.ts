import { expect, test } from "vitest";

import { isPale, materialColor } from "./materials";

test("knows a part by its colour, and has one for any other", () => {
  const colors = ["Steel Ingot", "Iron Plate", "Wire", "Rotor"].map(
    materialColor,
  );
  expect(new Set(colors).size).toBe(4);
  expect(materialColor("")).toBe(materialColor("Some modded part"));
});

test("tells pale colours, on which the dashes are dark", () => {
  expect(isPale(materialColor("Silica"))).toBe(true);
  expect(isPale(materialColor("Steel Ingot"))).toBe(false);
});
