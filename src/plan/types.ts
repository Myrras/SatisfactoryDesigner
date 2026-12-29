/**
 * The factory graph as the user builds it. Plain serialisable data: Rust gets it
 * as JSON over IPC, so change these shapes only in lockstep with it.
 */

export interface Plan {
  /** What a file says it holds; the backend writes it. */
  format?: "satisfactory-designer";
  version: 1;
  nodes: PlanNode[];
  connections: PlanConnection[];
  /** Left out when all are 1. */
  multipliers?: Multipliers;
}

/** Game settings of this factory, numbers as typed; left out for 1. */
export interface Multipliers {
  /** Times the inputs of every recipe that does not ignore it. */
  input?: string;
  /** Times the power that is used. Only stored for now. */
  power?: string;
  /** Times what the Space Elevator takes. */
  spaceElevator?: string;
}

/** A place on a canvas, in its coordinates. */
export interface Point {
  x: number;
  y: number;
}

export interface PlanNode {
  id: string;
  /** The outpost it sits in, `null` at the top level. */
  parent: string | null;
  x: number;
  y: number;
  /** Raw text as typed, `""` = no limit. */
  limit: string;
  kind: NodeKind;
  /** The port numbers from top to bottom; left out for the normal order. */
  inputOrder?: number[];
  outputOrder?: number[];
  /**
   * The limit and the shown value are parts per minute instead of a number of
   * machines. This and what follows is left out for the default of the machine.
   */
  ppm?: boolean;
  /** The variant of a multi-machine, such as "Miner Mk.3". */
  machine?: string;
  /** The capacity of a multi-machine, such as "Pure". */
  capacity?: string;
  /** Percent, as typed. */
  clock?: string;
  /** Somersloops per machine. */
  shards?: number;
  /** A name the user gave it. An outpost has its own in `kind`. */
  title?: string;
  /**
   * The machines, or copies of a blueprint, are rounded up and run at a lower
   * clock speed; `clock` then has no effect.
   */
  autoRound?: boolean;
  /**
   * Checked off as built in the game. Has no meaning on an outpost: that is
   * built once everything in it is.
   */
  built?: true;
}

export type StorageMode =
  "partiallyFull" | "full" | "empty" | "inputEqualsOutput";

export type NodeKind =
  | { type: "recipe"; recipe: string }
  | { type: "splurger" }
  | { type: "prioritySplurger" }
  | { type: "prioritySplitter" }
  | { type: "priorityMerger" }
  | { type: "storage"; mode: StorageMode }
  | { type: "sink" }
  | { type: "depot" }
  | Outpost;

export interface Outpost {
  type: "outpost";
  title: string;
  /** Its contents can be built several times; the node's limit is how many. */
  blueprint: boolean;
  /** How many ports. */
  inputs: number;
  outputs: number;
}

/** Both ends of a connection lie on the same canvas. */
export interface PortRef {
  node: string;
  port: number;
  /**
   * The inner face of an outpost's port, so on the canvas of that outpost. What
   * goes `to` its input 0 comes back `from` its input 0 inside. Never `false`.
   */
  inside?: true;
}

export interface PlanConnection {
  id: string;
  from: PortRef;
  to: PortRef;
  /** `""` while only special nodes are linked and none has a part yet. */
  part: string;
  /** From source to target, on the canvas of the connection; never empty. */
  waypoints?: Point[];
  /** Checked off as built in the game. */
  built?: true;
}

/** Why a number is missing or not what was asked for. */
export interface Issue {
  kind:
    | "unknownRecipe"
    | "unknownSetting"
    /** The recipe has another part at `port`, or no such port. */
    | "wrongPart"
    | "unsolved"
    | "blueprint"
    | "unconnected"
    | "unlimited"
    | "unentered"
    | "negative"
    | "conflict"
    | "blocked"
    | "held";
  /** The best one to look at comes first. */
  nodes: string[];
  /** Those that have the same problem. */
  connections: string[];
  /** The one that blocks, holds back or does not fit. */
  port?: { output: boolean; port: number };
}

/** Exact fractions as strings; `null` = "?". */
export interface CalcResult {
  /** Of a blueprint its copies; an outpost that is none is not listed. */
  values: Record<string, string | null>;
  flows: Record<string, string | null>;
  /**
   * Keys are `${nodeId}:in:${port}` or `${nodeId}:out:${port}`. Without the
   * ports that may stay unconnected: those of a storage, and of an augmenter.
   */
  ports: Record<string, string | null>;
  /** Per storage what stays in it per minute, negative if it empties. */
  stored: Record<string, string | null>;
  /** Per node with auto round and a known value: its clock speed in percent. */
  clocks: Record<string, string>;
  /** There is one for every "?" on a node or connection. */
  issues: Issue[];
}
