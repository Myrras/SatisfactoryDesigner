import { expect, test } from "vitest";

import { machineToPlan, machineToView, toPlan, toView } from "./view";

test("a place on the plan survives the way to the canvas and back", () => {
  const p = { x: -752.5, y: 11 };
  expect(toPlan(toView(p))).toEqual(p);
  expect(machineToPlan(machineToView(p))).toEqual(p);
  expect(machineToPlan(machineToView(p, "storage"), "storage")).toEqual(p);
});
