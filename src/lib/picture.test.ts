import { expect, test, vi } from "vitest";

import { copy, pictureScale, shows, until } from "./picture";

test("a picture is sharp, and a huge factory stays within the limits", () => {
  expect(pictureScale(1000, 600)).toBe(2);
  for (const [width, height] of [
    [40_000, 2_000],
    [20_000, 20_000],
  ]) {
    const scale = pictureScale(width, height);
    expect(Math.max(width, height) * scale).toBeLessThanOrEqual(8192);
    expect(width * height * scale ** 2).toBeLessThanOrEqual(32_000_001);
  }
});

test("the copy shows the whole factory, without what is there to edit", () => {
  const canvas = document.createElement("div");
  canvas.innerHTML = `
    <div class="react-flow">
      <div class="react-flow__viewport" style="transform: scale(0.5)">
        <div class="react-flow__node selected" data-highlight="true">
          <input>
          <span data-editing>!</span>
          <button data-add-port="in">+</button>
        </div>
      </div>
    </div>`;
  const flow = canvas.querySelector<HTMLElement>(".react-flow")!;
  canvas.querySelector("input")!.value = "12";

  const shown = copy(flow, { x: -40, y: 80, width: 500, height: 300 });

  expect(shown.style.width).toBe("500px");
  const viewport = shown.querySelector<HTMLElement>(
    ".react-flow > .react-flow__viewport",
  )!;
  expect(viewport.style.transform).toBe("none");
  expect([viewport.style.left, viewport.style.top]).toEqual(["40px", "-80px"]);
  expect(shown.querySelector("input")!.getAttribute("value")).toBe("12");
  expect(shown.querySelector("[data-editing], button")).toBeNull();
  expect(shown.querySelector(".selected, [data-highlight]")).toBeNull();
  // The canvas itself stays as it was.
  expect(canvas.querySelector(".selected [data-editing]")).not.toBeNull();
});

test("a square shows something once it is not blank, and not the stand-in", () => {
  const pixels = (...grey: number[]) =>
    new Uint8ClampedArray(grey.flatMap((g) => [g, g, g, 255]));
  expect(shows(pixels(255, 255))).toBe(false);
  expect(shows(pixels(255, 0))).toBe(true);
  expect(shows(pixels(255, 0), pixels(255, 0))).toBe(false);
  expect(shows(pixels(255, 0), pixels(0, 255))).toBe(true);
});

test("waits until the picture is drawn, and gives up after a while", async () => {
  vi.useFakeTimers();
  let looks = 0;
  const drawn = until(() => ++looks === 3, 1000);
  await vi.advanceTimersByTimeAsync(100);
  await expect(drawn).resolves.toBeUndefined();

  const never = expect(until(() => false, 1000)).rejects.toThrow(
    "did not load",
  );
  await vi.advanceTimersByTimeAsync(1100);
  await never;
  vi.useRealTimers();
});
