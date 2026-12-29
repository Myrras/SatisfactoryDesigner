import { error } from "@tauri-apps/plugin-log";

/**
 * Writes to the app's log file. Never file contents or secrets. That logging
 * fails must not break the app.
 */
export function logErr(context: string, message: string): void {
  void error(`${context}: ${message}`).catch(() => undefined);
}
