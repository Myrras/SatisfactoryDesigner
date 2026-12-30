/**
 * Wire types for the Tauri IPC bridge. They mirror the serde shapes in
 * `src-tauri` / `designer-core` (camelCase): change them only in lockstep.
 */

import type { Multipliers, Plan, StorageMode } from "../plan/types";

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
  /** The parts that go through pipes, and are counted in m³. */
  fluids: string[];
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
  /** Show the map of the game behind the top level. */
  worldMap: boolean;
  /** The realistic one instead of the plain one. */
  realisticMap: boolean;
  numbers: Record<Place | `${Place}Hover`, NumberFormat>;
  /** Mark negative calculated values. */
  highlightInvalid: boolean;
  /** Mark values that differ from the entered ones. */
  highlightNonMatching: boolean;
  /** The summary panel as it was left. */
  summary: { open: boolean; scope: SummaryScope };
  /** See `defaultsKey` in `plan/machines`. */
  machines: Record<string, MachineDefaults>;
  /** The names of the alternate recipes that are unlocked in the user's game. */
  alternates: string[];
  /** The optimiser starts by itself after a change. */
  autoDesign: boolean;
  /**
   * The miners and nodes the optimiser counts with, as `machines`, which says so
   * for what is not in here.
   */
  extraction: Record<string, MachineDefaults>;
  /** The forms of the optimiser that are kept. */
  setups: { name: string; form: Form }[];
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

/** What can be asked of the optimiser. */
export interface Catalogue {
  products: string[];
  /** Per product that is power from one fuel, the generator: see `lib/power`. */
  power: Record<string, string>;
  /** What comes out of the ground. */
  raw: string[];
  /** The highest there is. */
  tier: number;
}

/** An amount per minute as typed, `""` for no limit. */
export interface Entry {
  part: string;
  perMinute: string;
}

/** What to make: so much per minute, or this share in percent of all that is made. */
export type Product = Entry & { share: string };

/** The form of the optimiser, as filled in. */
export interface Form {
  /** What is entered: how much to make, or how much there is to make it from. */
  by: "rates" | "available";
  products: Product[];
  /** Per resource as typed. What `""` means is up to `others`. */
  available: Record<string, string>;
  /** The resources without an amount are there without limit, and not absent. */
  others: boolean;
  elsewhere: Entry[];
  avoid: string[];
  /** Use every alternate recipe, unlocked or not. */
  all: boolean;
  maxTier: number | null;
  clock: string;
  round: "off" | "down" | "up";
  decimals: number;
  blueprint: boolean;
}

export interface OptimiseRequest {
  /** With `available` only the proportions between them count. */
  products: Entry[];
  /** Make as much as possible from these, and from no other resources. */
  available: Entry[] | null;
  /** The resources that are not in `available` are there too, without limit. */
  others: boolean;
  /** Parts from another factory. */
  elsewhere: Entry[];
  avoid: string[];
  /** The alternate recipes that may be used, `null` for all. */
  alternates: string[] | null;
  maxTier: number | null;
  /** The highest clock speed in percent, as typed. */
  clock: string;
  /** Go to amounts that all have at most this many decimals. */
  round: { decimals: number; up: boolean } | null;
  blueprint: boolean;
  multipliers: Multipliers | undefined;
}

export type Goal = "resources" | "machines" | "power";

/** A factory that is the best at its goal. */
export interface Design {
  goal: Goal;
  products: PartRate[];
  /** `over` is how much of it is more than there is. */
  supplied: (PartRate & { over: Amount; raw: boolean })[];
  /** Made, but not asked for. */
  left: (PartRate & { fluid: boolean })[];
  recipes: {
    recipe: string;
    machine: string;
    alternate: boolean;
    count: Amount;
    /** Percent. */
    clock: Amount;
    /** What all of them take if they are generators, else nothing. */
    burns: PartRate[];
  }[];
  machines: Amount;
  /** MW that is used on average: a fraction, or a decimal if inexact. */
  power: string;
  /** What the generators make, and what is left of that. */
  made: string;
  net: string;
  cost: PartAmount[];
  /** The outpost or blueprint, on an empty canvas. */
  plan: Plan;
  /** What goes over each connection of `plan`, by its id. */
  flows: Record<string, Amount | null>;
}

/** What to change to get a factory: all of it is needed. */
export interface Fix {
  changes: {
    /** `supply` is a part from another factory, `tier` the highest one to allow. */
    type: "supply" | "avoided" | "tier" | "alternate" | "resource";
    name: string | number;
    /** How much of the part it takes in total, if it is about a part. */
    perMinute: Amount | null;
  }[];
  /** What can be made then, empty if that takes another choice. */
  makes: PartRate[];
}

export type Outcome =
  /** One for each goal. */
  | { type: "designs"; designs: Design[] }
  /** Not with these choices. Without a `fix` nothing helps. */
  | { type: "impossible"; part: string; fix: Fix | null }
  /** The limits of `parts` are enough for this part of it. */
  | { type: "short"; percent: Amount; parts: string[]; fix: Fix | null }
  /** It can be made of these parts alone, and none of them has a limit. */
  | { type: "unlimited"; parts: string[] }
  /** Rounded down nothing is left. These are the least amounts. */
  | { type: "nothing"; least: Amount[] };
