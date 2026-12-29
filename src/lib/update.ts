import { getVersion } from "@tauri-apps/api/app";

const LATEST =
  "https://api.github.com/repos/Myrras/SatisfactoryDesigner/releases/latest";

/** Whether version `a` comes after `b`, both as `1.2.3`. */
export const isNewer = (a: string, b: string): boolean =>
  a.localeCompare(b, "en", { numeric: true }) > 0;

/** The version of the app, and the newest one if that is another. */
export async function checkUpdate(): Promise<{
  current: string;
  newer: string | null;
}> {
  const current = await getVersion();
  const response = await fetch(LATEST, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(10_000),
  });
  // There are no releases.
  if (response.status === 404) return { current, newer: null };
  if (!response.ok) throw new Error(`GitHub: ${response.status}`);
  const { tag_name } = (await response.json()) as { tag_name?: unknown };
  const latest = /^v?(\d+\.\d+\.\d+)$/.exec(String(tag_name))?.[1];
  return { current, newer: latest && isNewer(latest, current) ? latest : null };
}
