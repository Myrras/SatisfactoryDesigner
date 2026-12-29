import { renderHook } from "@testing-library/react";
import { expect, test } from "vitest";

import { useStable } from "./useStable";

test("only what changed is a new object", () => {
  const items = (x: number) => [
    { id: "a", x: 1 },
    { id: "b", x },
  ];
  const { result, rerender } = renderHook(({ x }) => useStable(items(x)), {
    initialProps: { x: 1 },
  });
  const [a, b] = result.current;
  rerender({ x: 2 });
  expect(result.current[0]).toBe(a);
  expect(result.current[1]).not.toBe(b);
  expect(result.current[1].x).toBe(2);
});
