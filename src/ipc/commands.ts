/**
 * Typed wrappers over every Tauri IPC command.
 *
 * All command rejections are `IpcError` shapes from the Rust side;
 * `toIpcError` normalizes anything else (bridge failures, plugin errors) into
 * the same shape so callers have exactly one error type to handle.
 */

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import type { CalcResult, Plan } from "../plan/types";
import type {
  Backup,
  Catalogue,
  Imported,
  Invite,
  IpcError,
  LoadedPlan,
  OptimiseRequest,
  Outcome,
  RecipeList,
  Selection,
  Settings,
  ShareEvent,
  Solver,
  Summary,
} from "./types";

/** Narrow an unknown rejection to the structured `IpcError` shape. */
export function isIpcError(value: unknown): value is IpcError {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as IpcError).message === "string" &&
    typeof (value as IpcError).kind === "string"
  );
}

/** Coerce any rejection into an `IpcError` (kind `"unknown"` as fallback). */
export function toIpcError(value: unknown): IpcError {
  if (isIpcError(value)) return value;
  if (value instanceof Error)
    return { message: value.message, kind: "unknown" };
  return { message: String(value), kind: "unknown" };
}

/** An Edit item of the macOS menu bar, all but Paste. Returns how to stop. */
export function onEditMenu(
  run: (action: "undo" | "redo" | "selectAll" | "copy" | "cut") => void,
): () => void {
  const listening = listen<Parameters<typeof run>[0]>("edit-menu", (e) =>
    run(e.payload),
  );
  return () => void listening.then((stop) => stop());
}

/** Opens the page of the newest version in the browser. */
export function releaseOpen(): Promise<void> {
  return invoke("release_open");
}

/** Opens the website of who made the realistic map in the browser. */
export function mapMakerOpen(): Promise<void> {
  return invoke("map_maker_open");
}

export function recipeList(): Promise<RecipeList> {
  return invoke("recipe_list");
}

/** Asks for the docs file of the game; `null` when that was cancelled. */
export function gameDataLoad(): Promise<RecipeList | null> {
  return invoke("game_data_load");
}

/** Back to the data that come with the app. */
export function gameDataReset(): Promise<RecipeList> {
  return invoke("game_data_reset");
}

/** Fails with kind `"cancelled"` when another call or a stop overtakes it. */
export function planCalculate(plan: Plan, mode: Solver): Promise<CalcResult> {
  return invoke("plan_calculate", { plan, mode });
}

export function planCalculateStop(): Promise<void> {
  return invoke("plan_calculate_stop");
}

export function planSummary(
  plan: Plan,
  result: CalcResult,
  selection: Selection,
): Promise<Summary> {
  return invoke("plan_summary", { plan, result, selection });
}

export function optimiseCatalogue(): Promise<Catalogue> {
  return invoke("optimise_catalogue");
}

/** Fails with kind `"cancelled"` when another call or a stop overtakes it. */
export function optimise(request: OptimiseRequest): Promise<Outcome> {
  return invoke("optimise", { request });
}

export function optimiseStop(): Promise<void> {
  return invoke("optimise_stop");
}

/** The unlocked alternate recipes in a save; `null` when the dialog was cancelled. */
export function unlockedImport(): Promise<string[] | null> {
  return invoke("unlocked_import");
}

export function planLoad(): Promise<LoadedPlan> {
  return invoke("plan_load");
}

/** Hand over the latest plan, to be written when the app closes. */
export function planSync(plan: Plan): Promise<void> {
  return invoke("plan_sync", { plan });
}

export function planSave(plan: Plan): Promise<void> {
  return invoke("plan_save", { plan });
}

export function planExport(plan: Plan): Promise<void> {
  return invoke("plan_export", { plan });
}

/** Asks where to save it. */
export function pictureExport(png: Uint8Array): Promise<void> {
  return invoke("picture_export", png);
}

/** `null` when the dialog was cancelled. */
export function planImport(): Promise<Imported | null> {
  return invoke("plan_import");
}

export function backupList(): Promise<Backup[]> {
  return invoke("backup_list");
}

export function backupRead(name: string): Promise<Plan> {
  return invoke("backup_read", { name });
}

export function settingsLoad(): Promise<Settings> {
  return invoke("settings_load");
}

export function settingsSave(settings: Settings): Promise<void> {
  return invoke("settings_save", { settings });
}

/** For what the backend shows by itself. */
export function languageUse(code: string): Promise<void> {
  return invoke("language_use", { code });
}

/** Ends what was shared before. */
export function shareStart(): Promise<Invite> {
  return invoke("share_start");
}

export function shareJoin(code: string): Promise<void> {
  return invoke("share_join", { code });
}

/** Resolves when there is room for the next, so wait for it. */
export function shareSend(message: Uint8Array): Promise<void> {
  return invoke("share_send", message);
}

/** Waits for what happens next. */
export async function shareNext(): Promise<ShareEvent> {
  const bytes = new Uint8Array(await invoke<ArrayBuffer>("share_next"));
  const body = bytes.subarray(1);
  switch (bytes[0]) {
    case 0:
      return { type: "message", body };
    case 1:
      return { type: "connected" };
    case 2:
      return { type: "lost" };
    case 3:
      return { type: "left" };
    case 4:
      return { type: "ended", reason: new TextDecoder().decode(body) };
    default:
      return { type: "ended", reason: "stopped" };
  }
}

export function shareStop(): Promise<void> {
  return invoke("share_stop");
}
