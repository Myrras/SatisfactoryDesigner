/**
 * Wire types for the Tauri IPC bridge. They mirror the serde shapes in
 * `src-tauri` / `designer-core` (camelCase): change them only in lockstep.
 */

import type { Plan, StorageMode } from "../plan/types";

/** An exact fraction such as `"25/12"`. */
export type Amount = string;

export interface PartRate {
  part: string;
  perMinute: Amount;
}

export interface Recipe {
  name: string;
  machine: string;
  machineIcon: string;
  alternate: boolean;
  inputs: PartRate[];
  outputs: PartRate[];
  ignoreInputMultiplier?: boolean;
  spaceElevatorMultiplier?: boolean;
}

export interface Variant {
  name: string;
  default: boolean;
  ratio: Amount;
  /** Its clock speed can be set. */
  overclock: boolean;
  /** Most somersloops it takes. */
  shards: number;
  /** What each somersloop adds to the output. */
  boost: Amount;
}

export interface Capacity {
  name: string;
  default: boolean;
  ratio: Amount;
  /** `0xRRGGBB`. */
  color: number | null;
}

/** What can be set on the machines a recipe or special node runs on. */
export interface MachineInfo {
  name: string;
  /** A multi-machine, which has defaults of its own. */
  multi: boolean;
  showPpm: boolean;
  autoRound: boolean;
  defaultMax: Amount | null;
  /** At least the default, which runs if nothing else is chosen. */
  variants: Variant[];
  capacities: Capacity[];
}

export interface RecipeList {
  /** Ends in the separator of the OS. */
  iconDir: string;
  recipes: Recipe[];
  machines: MachineInfo[];
  /** Where the data come from: the app, or the game of the user. */
  gameData:
    | { source: "builtIn" }
    /** Milliseconds since 1970. */
    | { source: "own"; loadedAt: number }
    /** The user's own cannot be read any more, so it is the app's. */
    | { source: "broken" };
  /** The same for a friend's app if all game data are. */
  fingerprint: string;
}

/** What new machines of one kind start with, unset for the game data's. */
export interface MachineDefaults {
  ppm?: boolean | null;
  /** As typed, `""` for none. */
  limit?: string | null;
  autoRound?: boolean | null;
  machine?: string | null;
  capacity?: string | null;
  mode?: StorageMode | null;
}

export interface LoadedPlan {
  /** `null` when nothing was saved yet, or the saved file is damaged. */
  plan: Plan | null;
  /** The saved file was unreadable and has been moved to `keptAs`. */
  damaged: { kind: string; keptAs: string } | null;
}

/** Something of an imported file that could not be carried over. */
export interface Remark {
  code:
    | "unknownNode"
    | "unknownContainer"
    | "unknownKey"
    | "notCarriedOver"
    | "connection";
  detail: string;
  count: number;
}

export interface Imported {
  plan: Plan;
  remarks: Remark[];
}

export interface Backup {
  name: string;
  /** Milliseconds since 1970. */
  savedAt: number;
}

/** What a friend needs to join. */
export interface Invite {
  code: string;
  /** No relay could be reached: it only works within the same network. */
  local: boolean;
}

/** What happens while sharing. */
export type ShareEvent =
  | { type: "message"; body: Uint8Array }
  /** There is a friend, for the first time or again. */
  | { type: "connected" }
  /** The connection is gone, but may come back. */
  | { type: "lost" }
  /** The guest left; the host can still be joined. */
  | { type: "left" }
  /** The reason is the `kind` of an `IpcError`. */
  | { type: "ended"; reason: string };

/** Structured error every IPC command can reject with (`IpcError`). */
export interface IpcError {
  /** Human-readable, sanitized description. */
  message: string;
  /** Stable machine-readable category, e.g. `"invalidPlan"`. */
  kind: string;
}

export interface NumberFormat {
  style: "fraction" | "decimal";
  /** 0 to 10. */
  decimals: number;
  rounding: "nearest" | "up" | "down";
}

/** A place where calculated numbers appear; each has a hover text too. */
export type Place =
  "machine" | "connection" | "port" | "power" | "sinkPoints" | "summary";

export type Solver = "full" | "basic" | "manual" | "none";

export type ConnectionStyle = "curves" | "direct" | "2d";

/** What new and moved things snap to while it is `on`. */
export interface Grid {
  on: boolean;
  /** 1 to 1000. */
  x: number;
  y: number;
}

export interface Settings {
  /** `null` until one is chosen: the system's language. */
  language: string | null;
  theme: "system" | "light" | "dark";
  /** Ask GitHub for a newer version when the app starts. */
  checkUpdates: boolean;
  /** Percent. */
  uiSize: number;
  /** Percent, 75 to 175, as the two below. */
  iconSize: number;
  factorySize: number;
  waypointSize: number;
  dragSensitivity: number;
  solver: Solver;
  autosave: boolean;
  autosaveMinutes: number;
  backups: number;
  connectionStyle: ConnectionStyle;
  machineGrid: Grid;
  waypointGrid: Grid;
  numbers: Record<Place | `${Place}Hover`, NumberFormat>;
  /** Mark negative calculated values. */
  highlightInvalid: boolean;
  /** Mark values that differ from the entered ones. */
  highlightNonMatching: boolean;
  /** The summary panel as it was left. */
  summary: { open: boolean; scope: SummaryScope };
  /** See `defaultsKey` in `plan/machines`. */
  machines: Record<string, MachineDefaults>;
}

export type SummaryScope =
  "everything" | "outpost" | "outpostBelow" | "selected" | "selectedBelow";

/** Which part of the factory to add up. */
export interface Selection {
  scope: SummaryScope;
  /** The opened outpost, `null` at the top level. */
  level: string | null;
  /** The selected nodes of that canvas. */
  selected: string[];
}

export interface PartAmount {
  part: string;
  amount: Amount;
}

/** The machines of one node, for one copy of the blueprints around it. */
export interface NodeSummary {
  count: Amount;
  /** Percent. */
  clock: Amount;
  /** Power is a fraction, or a decimal such as `"13.4"` if inexact. */
  power: { made: boolean; average: string; peak: string } | null;
  inputPoints: Amount;
  outputPoints: Amount;
  cost: PartAmount[];
}

/** Per minute: `mined` to `fromStorage` come in, the rest goes out. */
export interface PartTotals {
  part: string;
  tier: string;
  mined: Amount;
  produced: Amount;
  incoming: Amount;
  unmade: Amount;
  fromStorage: Amount;
  consumed: Amount;
  outgoing: Amount;
  unused: Amount;
  sunk: Amount;
  intoStorage: Amount;
  /** Sink points per minute. */
  points: Amount;
  /** The machines that make or use it. */
  nodes: string[];
}

export interface PowerTotals {
  usedAverage: string;
  usedMax: string;
  madeAverage: string;
  madeMin: string;
  /** What all augmenters of the plan add, in percent. */
  boost: Amount;
  boostedAverage: string;
  boostedMin: string;
  netAverage: string;
  netMin: string;
}

export interface Summary {
  nodes: Record<string, NodeSummary>;
  parts: PartTotals[];
  power: PowerTotals;
  points: Amount;
  machines: { name: string; clock: Amount; count: Amount; built: Amount }[];
  costs: PartAmount[];
  /** Machines in the scope that are left out: they have no number. */
  unknown: number;
}
