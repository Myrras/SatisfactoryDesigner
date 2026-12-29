import { expect, it, vi } from "vitest";

import { iconSrc } from "./icons";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => path,
}));

it("puts nothing between the folder and the file name", () => {
  // Windows does not take a `/` in a path that starts with `\\?\`.
  const dir = "\\\\?\\C:\\Satisfactory Designer\\game\\icons\\";
  expect(iconSrc(dir, "Miner Mk.1")).toBe(`${dir}Miner_Mk.1.png`);
});
