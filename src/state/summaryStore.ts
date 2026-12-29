import { create } from "zustand";

import { planSummary, toIpcError } from "../ipc/commands";
import type { Summary } from "../ipc/types";
import { logErr } from "../lib/log";
import { usePlanStore } from "./planStore";
import { useSettingsStore } from "./settingsStore";

interface SummaryState {
  /** `null` while there are no numbers. */
  summary: Summary | null;
  /** The part whose machines are highlighted. */
  part: string | null;
  highlight: (part: string) => void;
}

export const useSummaryStore = create<SummaryState>((set) => ({
  summary: null,
  part: null,
  highlight: (part) =>
    set((state) => ({ part: state.part === part ? null : part })),
}));

/** Add up after each calculation and each change of scope. Returns how to stop. */
export function keepSummarised(): () => void {
  let latest = 0;
  let seen: unknown[] = [];
  const check = () => {
    const { result, calculated, view } = usePlanStore.getState();
    const { scope } = useSettingsStore.getState().settings.summary;
    // Selecting matters only to the scopes that are about the selection.
    const selected = scope.startsWith("selected") ? view.selected : null;
    const next = [result, view.level, scope, selected];
    if (next.every((value, i) => value === seen[i])) return;
    seen = next;
    const request = ++latest;
    if (!result || result === "unknown") {
      useSummaryStore.setState({ summary: null });
      return;
    }
    const selection = {
      scope,
      level: view.level,
      selected: [...(selected ?? [])],
    };
    planSummary(calculated, result, selection)
      .then((summary) => {
        if (request === latest) useSummaryStore.setState({ summary });
      })
      .catch((e: unknown) => {
        if (request !== latest) return;
        logErr("plan_summary", toIpcError(e).message);
        useSummaryStore.setState({ summary: null });
      });
  };
  const unsubscribe = [
    usePlanStore.subscribe(check),
    useSettingsStore.subscribe(check),
  ];
  check();
  return () => {
    latest++;
    unsubscribe.forEach((stop) => stop());
  };
}
