import { useEffect, useLayoutEffect } from "react";

import Calculating from "./components/Calculating";
import Canvas from "./components/Canvas";
import Optimiser from "./components/Optimiser";
import Settings from "./components/Settings";
import SummaryPanel from "./components/SummaryPanel";
import { languageUse, toIpcError } from "./ipc/commands";
import { t } from "./lib/i18n";
import { keepIcons } from "./lib/icons";
import { logErr } from "./lib/log";
import { keepCalculated } from "./state/calculation";
import { keepSaved, useFileStore } from "./state/fileStore";
import { useOptimiserStore } from "./state/optimiserStore";
import { useRecipeStore } from "./state/recipeStore";
import {
  factorySize,
  useSettingsStore,
  useSolver,
  waypointSize,
} from "./state/settingsStore";
import { keepSummarised } from "./state/summaryStore";
import styles from "./App.module.css";

export default function App() {
  const { list, error, load } = useRecipeStore();
  const { ready, loadError, open, checkUpdate } = useFileStore();

  const settingsOpen = useSettingsStore((s) => s.open);
  const optimising = useOptimiserStore((s) => s.open);
  const loadSettings = useSettingsStore((s) => s.load);
  const theme = useSettingsStore((s) => s.settings.theme);
  const loaded = useSettingsStore((s) => s.loaded);
  const iconSize = useSettingsStore((s) => s.settings.iconSize / 100);
  const factory = useSettingsStore((s) => factorySize(s.settings));
  const waypoint = useSettingsStore((s) => waypointSize(s.settings));
  const language = useSettingsStore((s) => s.language);

  useEffect(() => void loadSettings(), [loadSettings]);

  const broken = list?.gameData.source === "broken";
  useEffect(() => {
    const { notice, notify } = useFileStore.getState();
    if (ready && broken && !notice) notify(t("gameData.broken"));
  }, [ready, broken]);

  const checking = useSettingsStore((s) => s.loaded && s.settings.checkUpdates);
  // Once the factory is open, whose own message goes first.
  useEffect(() => {
    if (ready && checking) void checkUpdate(false);
  }, [ready, checking, checkUpdate]);

  useEffect(() => {
    document.documentElement.lang = language;
    languageUse(language).catch((e: unknown) =>
      logErr("language_use", toIpcError(e).message),
    );
  }, [language]);

  useEffect(() => {
    const light = window.matchMedia?.("(prefers-color-scheme: light)");
    const apply = () => {
      const system = light?.matches ? "light" : "dark";
      document.documentElement.dataset.theme =
        theme === "system" ? system : theme;
    };
    apply();
    light?.addEventListener("change", apply);
    return () => light?.removeEventListener("change", apply);
  }, [theme]);

  // Before the canvas measures its machines.
  useLayoutEffect(() => {
    const { style } = document.documentElement;
    style.setProperty("--icon-size", String(iconSize));
    style.setProperty("--factory-size", String(factory));
    style.setProperty("--waypoint-size", String(waypoint));
  }, [iconSize, factory, waypoint]);

  useEffect(() => {
    void load();
    void open();
  }, [load, open]);

  useEffect(() => (ready ? keepSaved() : undefined), [ready]);

  useEffect(() => keepSummarised(), []);
  useEffect(() => keepIcons(), []);

  const solver = useSolver();
  const shown = ready && !!list;
  // Again with other game data, which `list` stands for.
  useEffect(
    () => (shown ? keepCalculated(solver) : undefined),
    [shown, solver, list],
  );

  const failure = error ?? loadError;
  return (
    <main className={styles.app}>
      {failure ? (
        <p role="alert" className={styles.error}>
          {failure.message}
        </p>
      ) : (
        list &&
        ready &&
        loaded && (
          <>
            <div
              className={styles.workspace}
              inert={settingsOpen || optimising}
            >
              <div className={styles.canvas}>
                <Canvas {...list} />
              </div>
              <SummaryPanel iconDir={list.iconDir} />
              <Calculating />
            </div>
            {settingsOpen && <Settings />}
            {optimising && <Optimiser {...list} />}
          </>
        )
      )}
    </main>
  );
}
