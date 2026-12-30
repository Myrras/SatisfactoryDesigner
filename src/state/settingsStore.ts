import { create } from "zustand";

import { settingsLoad, settingsSave, toIpcError } from "../ipc/commands";
import type { Settings, Solver } from "../ipc/types";
import { TWO_DECIMALS } from "../lib/amount";
import { pickLanguage, type Language } from "../lib/language";
import { logErr } from "../lib/log";
import { FACTORY_SIZE, WAYPOINT_SIZE } from "../lib/view";

const hover = { ...TWO_DECIMALS, style: "fraction" as const };

/** As the backend's, for before it has answered. */
export const DEFAULTS: Settings = {
  language: null,
  theme: "system",
  checkUpdates: true,
  uiSize: 100,
  iconSize: 100,
  factorySize: 100,
  waypointSize: 100,
  dragSensitivity: 4,
  solver: "full",
  autosave: true,
  autosaveMinutes: 5,
  backups: 10,
  connectionStyle: "curves",
  machineGrid: { on: false, x: 10, y: 10 },
  waypointGrid: { on: false, x: 10, y: 10 },
  worldMap: false,
  realisticMap: false,
  numbers: {
    machine: TWO_DECIMALS,
    connection: TWO_DECIMALS,
    port: TWO_DECIMALS,
    machineHover: hover,
    connectionHover: hover,
    portHover: hover,
    power: TWO_DECIMALS,
    powerHover: hover,
    sinkPoints: TWO_DECIMALS,
    sinkPointsHover: hover,
    summary: TWO_DECIMALS,
    summaryHover: hover,
  },
  highlightInvalid: true,
  highlightNonMatching: true,
  summary: { open: false, scope: "everything" },
  machines: {},
  alternates: [],
  autoDesign: true,
  extraction: {},
  setups: [],
};

const inUse = ({ language }: Settings) =>
  pickLanguage([...(language ? [language] : []), ...navigator.languages]);

interface SettingsState {
  settings: Settings;
  /** The stored settings were read. */
  loaded: boolean;
  /** The language in use. */
  language: Language;
  /** The settings screen is shown. */
  open: boolean;
  /** Why the last change was not saved. */
  error: string | null;
  load: () => Promise<void>;
  change: (patch: Partial<Settings>) => void;
  show: (open: boolean) => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => {
  const fail = (what: string, error: unknown) => {
    const { message } = toIpcError(error);
    logErr(what, message);
    return message;
  };

  return {
    settings: DEFAULTS,
    loaded: false,
    language: "en",
    open: false,
    error: null,

    load: async () => {
      let settings = DEFAULTS;
      try {
        settings = await settingsLoad();
      } catch (e) {
        fail("settings_load", e);
      }
      set({ settings, loaded: true, language: inUse(settings) });
    },

    change: (patch) => {
      const settings = { ...get().settings, ...patch };
      set({ settings, language: inUse(settings), error: null });
      settingsSave(settings).catch((e: unknown) =>
        set({ error: fail("settings_save", e) }),
      );
    },

    show: (open) => set({ open }),
  };
});

/** How large machines, and the labels and points on lines, are drawn. */
export const factorySize = (s: Settings) =>
  (s.factorySize * FACTORY_SIZE) / 100;
export const waypointSize = (s: Settings) =>
  (s.waypointSize * WAYPOINT_SIZE) / 100;

/** Which solver to calculate with. */
export const useSolver = (): Solver =>
  useSettingsStore((s) => s.settings.solver);
