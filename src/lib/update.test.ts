import { afterEach, expect, test, vi } from "vitest";

import { checkUpdate, isNewer } from "./update";

vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.9.1" }));

afterEach(() => void vi.unstubAllGlobals());

test("compares versions by number", () => {
  const newer = ["0.9.2", "0.10.0", "0.9.10", "1.0.0"];
  for (const version of newer) {
    expect(isNewer(version, "0.9.1"), version).toBe(true);
    expect(isNewer("0.9.1", version), version).toBe(false);
  }
  expect(isNewer("0.9.1", "0.9.1")).toBe(false);
});

const answer = (status: number, body: unknown) =>
  vi.stubGlobal(
    "fetch",
    async () => new Response(JSON.stringify(body), { status }),
  );

test("only takes a release that is newer", async () => {
  for (const [tag, newer] of [
    ["v0.10.0", "0.10.0"],
    ["v0.9.1", null],
    ["v0.8.0", null],
    ["nightly", null],
    [undefined, null],
  ] as const) {
    answer(200, { tag_name: tag });
    expect(await checkUpdate()).toEqual({ current: "0.9.1", newer });
  }
  answer(404, { message: "Not Found" });
  expect(await checkUpdate()).toEqual({ current: "0.9.1", newer: null });
  answer(403, { message: "rate limit" });
  await expect(checkUpdate()).rejects.toThrow("403");
});
