/**
 * Stands in for the Tauri backend when the dev server runs in a plain browser.
 * Loaded by `main.tsx` in dev only; icons come from `game/`.
 */

import { mockIPC } from "@tauri-apps/api/mocks";

import type {
  Design,
  MachineInfo,
  Recipe,
  RecipeList,
  Settings,
  Summary,
} from "../ipc/types";
import type { CalcResult, Plan } from "../plan/types";
import { DEFAULTS } from "../state/settingsStore";

const recipe = (
  name: string,
  machine: string,
  inputs: Record<string, string>,
  outputs: Record<string, string>,
  alternate = false,
): Recipe => {
  const rates = (parts: Record<string, string>) =>
    Object.entries(parts).map(([part, perMinute]) => ({ part, perMinute }));
  return {
    name,
    machine,
    machineIcon: machine === "Miner" ? "Miner Mk.1" : machine,
    alternate,
    inputs: rates(inputs),
    outputs: rates(outputs),
  };
};

const recipes = [
  recipe("Iron Ore", "Miner", {}, { "Iron Ore": "1" }),
  recipe("Iron Ingot", "Smelter", { "Iron Ore": "30" }, { "Iron Ingot": "30" }),
  recipe(
    "Iron Rod",
    "Constructor",
    { "Iron Ingot": "15" },
    { "Iron Rod": "15" },
  ),
  recipe(
    "Iron Plate",
    "Constructor",
    { "Iron Ingot": "30" },
    { "Iron Plate": "20" },
  ),
  recipe("Screw", "Constructor", { "Iron Rod": "10" }, { Screw: "40" }),
  recipe(
    "Cast Screw",
    "Constructor",
    { "Iron Ingot": "25/2" },
    { Screw: "50" },
    true,
  ),
  recipe(
    "Rotor",
    "Assembler",
    { "Iron Rod": "20", Screw: "100" },
    { Rotor: "4" },
  ),
  recipe(
    "Reinforced Iron Plate",
    "Assembler",
    { "Iron Plate": "30", Screw: "60" },
    { "Reinforced Iron Plate": "5" },
  ),
];

const machine = (name: string, shards = 0, boost = "1"): MachineInfo => ({
  name,
  multi: false,
  showPpm: false,
  autoRound: false,
  defaultMax: null,
  variants: [
    { name, default: true, ratio: "1", overclock: true, shards, boost },
  ],
  capacities: [],
});

const machines: MachineInfo[] = [
  {
    ...machine("Miner"),
    multi: true,
    showPpm: true,
    defaultMax: "60",
    variants: ["60", "120", "240"].map((ratio, i) => ({
      name: `Miner Mk.${i + 1}`,
      default: i === 0,
      ratio,
      overclock: true,
      shards: 0,
      boost: "1",
    })),
    capacities: [
      { name: "Impure", default: false, ratio: "1/2", color: 11883067 },
      { name: "Normal", default: true, ratio: "1", color: null },
      { name: "Pure", default: false, ratio: "2", color: 6200394 },
    ],
  },
  machine("Smelter", 1),
  machine("Constructor", 1),
  machine("Assembler", 2, "1/2"),
  machine("Storage Container"),
  machine("Industrial Storage Container"),
];

const list = (gameData: RecipeList["gameData"]): RecipeList => ({
  iconDir: "/game/icons/",
  recipes,
  machines,
  fluids: [],
  gameData,
  fingerprint: "",
});

/** A small factory to try things on. */
const node = (
  id: string,
  name: string,
  x: number,
  y: number,
  limit = "",
): Plan["nodes"][number] => ({
  id,
  parent: null,
  x,
  y,
  limit,
  kind: { type: "recipe", recipe: name },
});
const link = (from: string, to: string, part: string, port = 0) => ({
  id: `${from}-${to}`,
  from: { node: from, port: 0 },
  to: { node: to, port },
  part,
});

const plan: Plan = {
  version: 1,
  nodes: [
    node("ingot", "Iron Ingot", 198, 328, "2"),
    node("rod", "Iron Rod", 587, 146),
    node("screw", "Cast Screw", 587, 312),
    node("plate", "Iron Plate", 590, 490),
    node("rotor", "Rotor", 931, 211),
  ],
  connections: [
    link("ingot", "rod", "Iron Ingot"),
    link("ingot", "screw", "Iron Ingot"),
    link("ingot", "plate", "Iron Ingot"),
    link("rod", "rotor", "Iron Rod"),
    link("screw", "rotor", "Screw", 1),
  ],
};

const backups = [1, 2, 3].map((hour) => ({
  name: `${hour}.sfdesign`,
  savedAt: new Date(2026, 11, 28, 20 - hour).getTime(),
}));

/** Its numbers, which don't change along with it. */
const result: CalcResult = {
  values: { ingot: "2", rod: "8/7", screw: "12/7", plate: "5/7", rotor: "6/7" },
  flows: {
    "ingot-rod": "120/7",
    "ingot-screw": "150/7",
    "ingot-plate": "150/7",
    "rod-rotor": "120/7",
    "screw-rotor": "600/7",
  },
  ports: {
    "ingot:in:0": "60",
    "plate:out:0": "100/7",
    "rotor:out:0": "24/7",
  },
  stored: {},
  clocks: {},
  issues: [],
};

/** What the current file would hold; a reload starts over. */
let current = plan;

let settings: Settings = { ...DEFAULTS, checkUpdates: false };

/** The mock adds nothing up. */
const nothing: Summary = {
  nodes: {},
  parts: [],
  power: {
    usedAverage: "0",
    usedMax: "0",
    madeAverage: "0",
    madeMin: "0",
    boost: "0",
    boostedAverage: "0",
    boostedMin: "0",
    netAverage: "0",
    netMin: "0",
  },
  points: "0",
  machines: [],
  costs: [],
  unknown: 0,
};

/** The same small factory for every request and goal. */
const design: Omit<Design, "goal"> = {
  products: [{ part: "Iron Plate", perMinute: "40" }],
  supplied: [{ part: "Iron Ore", perMinute: "60", over: "0", raw: true }],
  left: [],
  recipes: [
    ["Iron Ingot", "Smelter"],
    ["Iron Plate", "Constructor"],
  ].map(([recipe, machine]) => ({
    recipe,
    machine,
    alternate: false,
    count: "2",
    clock: "100",
    burns: [],
  })),
  machines: "4",
  power: "16",
  made: "0",
  net: "-16",
  cost: [
    { part: "Iron Rod", amount: "10" },
    { part: "Wire", amount: "16" },
  ],
  flows: {},
  plan: {
    version: 1,
    nodes: [
      {
        ...node("outpost", "", 0, 0),
        kind: {
          type: "outpost",
          title: "Iron Plate",
          blueprint: false,
          inputs: 1,
          outputs: 1,
        },
      },
      { ...node("m0", "Iron Ingot", 0, 0, "2"), parent: "outpost" },
      { ...node("m1", "Iron Plate", 520, 0, "2"), parent: "outpost" },
    ],
    connections: [
      {
        ...link("outpost", "m0", "Iron Ore"),
        from: { node: "outpost", port: 0, inside: true },
      },
      link("m0", "m1", "Iron Ingot"),
      {
        ...link("m1", "outpost", "Iron Plate"),
        to: { node: "outpost", port: 0, inside: true },
      },
    ],
  },
};

export function mockTauri(): void {
  const answer = (command: string, args: unknown) => {
    const sent = (args as { plan?: Plan } | undefined)?.plan;
    switch (command) {
      case "settings_load":
        return settings;
      case "settings_save":
        settings = (args as { settings: Settings }).settings;
        return null;
      case "recipe_list":
      case "game_data_reset":
        return list({ source: "builtIn" });
      case "game_data_load":
        return list({ source: "own", loadedAt: Date.now() });
      case "plan_calculate":
        return result;
      case "plan_summary":
        return nothing;
      case "optimise_catalogue":
        return {
          products: ["Iron Ingot", "Iron Plate", "Iron Rod", "Screw", "Rotor"],
          power: { "power:Coal": "Coal-Powered Generator" },
          raw: ["Iron Ore", "Water"],
          tier: 9,
        };
      case "optimise":
        return {
          type: "designs",
          designs: ["resources", "machines", "power"].map((goal) => ({
            ...design,
            goal,
          })),
        };
      case "unlocked_import":
        return ["Cast Screw"];
      case "plan_load":
        return { plan: current, damaged: null };
      case "plan_save":
        current = sent!;
        return null;
      case "backup_list":
        return backups;
      case "backup_read":
        return { ...plan, nodes: plan.nodes.slice(0, 1), connections: [] };
      case "share_start":
      case "share_join":
        throw { kind: "network", message: "only in the app" };
      default:
        return null;
    }
  };
  mockIPC(answer, { shouldMockEvents: true });
  // Icons are plain URLs of the dev server.
  Object.assign(
    (window as unknown as { __TAURI_INTERNALS__: object }).__TAURI_INTERNALS__,
    { convertFileSrc: (path: string) => path },
  );
}
