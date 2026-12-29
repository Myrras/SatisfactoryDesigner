import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import App from "../App";
import type {
  Catalogue,
  Design,
  OptimiseRequest,
  Outcome,
  RecipeList,
} from "../ipc/types";
import { planText } from "../plan/clipboard";
import { emptyPlan } from "../plan/operations";
import type { Plan } from "../plan/types";
import { useFileStore } from "../state/fileStore";
import {
  EMPTY,
  isPositive,
  isReady,
  isValidClock,
  toRequest,
  useOptimiserStore,
} from "../state/optimiserStore";
import { usePlanStore } from "../state/planStore";
import { useRecipeStore } from "../state/recipeStore";
import { DEFAULTS, useSettingsStore } from "../state/settingsStore";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: () => Promise.resolve(() => {}),
}));
vi.mock("../lib/log", () => ({ logErr: vi.fn() }));

const recipe = (name: string, from: string, to: string) => ({
  name,
  machine: "Smelter",
  machineIcon: "Smelter",
  alternate: name.startsWith("Pure"),
  inputs: [{ part: from, perMinute: "30" }],
  outputs: [{ part: to, perMinute: "30" }],
});

const outpost: Plan = {
  version: 1,
  nodes: [
    {
      id: "outpost",
      parent: null,
      x: 0,
      y: 0,
      limit: "",
      kind: {
        type: "outpost",
        title: "Iron Ingot",
        blueprint: false,
        inputs: 1,
        outputs: 1,
      },
    },
    {
      id: "m0",
      parent: "outpost",
      x: 0,
      y: 0,
      limit: "1",
      clock: "100/3",
      autoRound: false,
      ppm: false,
      kind: { type: "recipe", recipe: "Iron Ingot" },
    },
  ],
  connections: [
    {
      id: "c0",
      from: { node: "outpost", port: 0, inside: true },
      to: { node: "m0", port: 0 },
      part: "Iron Ore",
    },
  ],
};
const design: Omit<Design, "goal"> = {
  products: [{ part: "Iron Ingot", perMinute: "33/100" }],
  supplied: [{ part: "Iron Ore", perMinute: "10", over: "1/2", raw: true }],
  left: [{ part: "Water", perMinute: "3", fluid: true }],
  recipes: [
    {
      recipe: "Iron Ingot",
      machine: "Smelter",
      alternate: false,
      count: "1",
      clock: "100/3",
    },
  ],
  machines: "1",
  power: "1.33",
  cost: [{ part: "Iron Rod", amount: "5" }],
  plan: outpost,
};
const designs: Outcome = {
  type: "designs",
  designs: (["resources", "machines", "power"] as const).map((goal) => ({
    ...design,
    goal,
  })),
};

const list: RecipeList = {
  iconDir: "/icons/",
  machines: [],
  fluids: [],
  recipes: [
    recipe("Iron Ingot", "Iron Ore", "Iron Ingot"),
    recipe("Pure Iron Ingot", "Iron Ore", "Iron Ingot"),
    recipe("Pure Copper Ingot", "Copper Ore", "Copper Ingot"),
  ],
  gameData: { source: "builtIn" },
  fingerprint: "",
};
const all: Catalogue = {
  products: ["Iron Ingot", "Copper Ingot"],
  raw: ["Iron Ore", "Copper Ore", "Water"],
  tier: 9,
};
let catalogue: () => Promise<Catalogue>;

/** What the backend answers to a request, and to an import. */
let answer: () => Promise<Outcome>;
let unlocked: () => Promise<string[] | null>;

const backend = async (command: string) => {
  switch (command) {
    case "settings_load":
      return { ...DEFAULTS, checkUpdates: false };
    case "recipe_list":
      return list;
    case "game_data_load":
      return { ...list, recipes: list.recipes.slice(0, 2) };
    case "optimise_catalogue":
      return catalogue();
    case "optimise":
      return answer();
    case "unlocked_import":
      return unlocked();
    case "plan_calculate":
      return {
        values: {},
        flows: {},
        ports: {},
        stored: {},
        clocks: {},
        issues: [],
      };
    case "backup_list":
      return [];
    case "plan_load":
      return { plan: null, damaged: null };
    default:
      return null;
  }
};
const requests = () =>
  invoke.mock.calls
    .filter(([command]) => command === "optimise")
    .map(([, args]) => (args as { request: OptimiseRequest }).request);

beforeEach(() => {
  useSettingsStore.setState(useSettingsStore.getInitialState());
  useFileStore.setState(useFileStore.getInitialState());
  usePlanStore.setState(usePlanStore.getInitialState());
  useOptimiserStore.setState(useOptimiserStore.getInitialState());
  catalogue = async () => all;
  answer = async () => designs;
  unlocked = async () => null;
  invoke.mockReset();
  invoke.mockImplementation(backend);
});

async function open() {
  render(<App />);
  await act(async () => {});
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Optimiser…" }));
  return screen.getByRole("dialog", { name: "Optimiser" });
}

const button = (name: string) => screen.getByRole("button", { name });

async function addProduct() {
  await userEvent.selectOptions(
    screen.getByLabelText("Add a product"),
    "Iron Ingot",
  );
}

test("designs a factory and puts it on the canvas as one step", async () => {
  await open();
  expect(button("Design the factory")).toBeDisabled();
  await addProduct();
  const amount = screen.getByLabelText("Iron Ingot: Parts per minute");
  await userEvent.clear(amount);
  expect(button("Design the factory")).toBeDisabled();
  await userEvent.type(amount, "1/3");
  await userEvent.selectOptions(
    screen.getByLabelText("Round off the products"),
    "down",
  );
  await userEvent.click(button("Design the factory"));

  expect(requests()).toEqual([
    {
      products: [{ part: "Iron Ingot", perMinute: "1/3" }],
      available: null,
      elsewhere: [],
      avoid: [],
      alternates: [],
      maxTier: null,
      clock: "100",
      round: { decimals: 2, up: false },
      blueprint: false,
      multipliers: undefined,
    },
  ]);
  const card = within(screen.getByRole("region", { name: "Least power" }));
  expect(card.getByText("0.33 /min")).toBeInTheDocument();
  expect(card.getByText(/^More than there is/)).toHaveTextContent("0.5");
  expect(card.getByText(/^No AWESOME Sink/)).toBeInTheDocument();

  await userEvent.click(card.getByRole("button"));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  const { plan, past } = usePlanStore.getState();
  expect(past).toEqual([emptyPlan]);
  const [parent, machine] = plan.nodes;
  expect(parent.kind).toEqual(outpost.nodes[0].kind);
  expect(machine).toMatchObject({
    parent: parent.id,
    clock: "100/3",
    autoRound: false,
  });
  expect(plan.connections).toHaveLength(1);
});

test("reads the unlocked recipes from a save, and says why it could not", async () => {
  await open();
  unlocked = async () => ["Pure Iron Ingot"];
  await userEvent.click(button("Import from your save…"));
  expect(screen.getByText("Unlocked: 1 / 2")).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith("settings_save", {
    settings: expect.objectContaining({ alternates: ["Pure Iron Ingot"] }),
  });

  unlocked = () => Promise.reject({ kind: "notASave", message: "no" });
  await userEvent.click(button("Import from your save…"));
  expect(screen.getByRole("alert")).toHaveTextContent("This is not a save");
  expect(screen.getByText("Unlocked: 1 / 2")).toBeInTheDocument();

  // Or by hand.
  await userEvent.click(screen.getByLabelText("Pure Copper Ingot"));
  await userEvent.click(screen.getByLabelText("Pure Iron Ingot"));
  await addProduct();
  await userEvent.click(button("Design the factory"));
  await userEvent.click(screen.getByRole("radio", { name: "All" }));
  await userEvent.click(button("Design the factory"));
  expect(requests().map((r) => r.alternates)).toEqual([
    ["Pure Copper Ingot"],
    null,
  ]);
});

test("explains why there is no factory", async () => {
  await open();
  await addProduct();
  const outcomes: [Outcome, string][] = [
    [
      {
        type: "impossible",
        part: "Iron Ingot",
        needs: [{ type: "avoided", name: "Iron Ore" }],
      },
      "Iron Ingot cannot be made with these choices. It takes this:Iron Ore, which you avoid",
    ],
    [
      { type: "short", percent: "200/3", parts: ["Iron Ore"] },
      "There is enough for 66.66% of this. These have a limit: Iron Ore.",
    ],
    [{ type: "unlimited" }, "Nothing limits how much can be made."],
    [
      { type: "nothing", least: ["1/100"] },
      "Rounded down nothing is left. The least that fits these decimals is 0.01 Iron Ingot per minute.",
    ],
  ];
  for (const [outcome, text] of outcomes) {
    answer = async () => outcome;
    await userEvent.click(button("Design the factory"));
    expect(screen.getByRole("alert")).toHaveTextContent(text);
  }
  answer = () => Promise.reject({ kind: "internal", message: "broken" });
  await userEvent.click(button("Design the factory"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "It did not work: broken",
  );
});

test("can be stopped, and what comes in late is not shown", async () => {
  await open();
  await addProduct();
  let finish: (outcome: Outcome) => void = () => {};
  answer = () => new Promise((resolve) => (finish = resolve));
  await userEvent.click(button("Design the factory"));
  await userEvent.click(button("Stop"));
  expect(invoke).toHaveBeenCalledWith("optimise_stop");
  await act(async () => finish(designs));
  expect(screen.queryByText("Fewest machines")).not.toBeInTheDocument();
  expect(button("Design the factory")).toBeEnabled();

  // A change makes what is shown out of date.
  answer = async () => designs;
  await userEvent.click(button("Design the factory"));
  expect(screen.getByText("Fewest machines")).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText("Highest clock speed %"), "1");
  expect(screen.queryByText("Fewest machines")).not.toBeInTheDocument();
});

test("leaves the canvas behind it alone", async () => {
  render(<App />);
  await act(async () => {});
  act(() => usePlanStore.getState().update(() => outpost));
  await userEvent.keyboard("{Control>}a{/Control}");
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  // Selected, so there is something to delete.
  expect(screen.getByRole("menuitem", { name: /^Copy/ })).toBeEnabled();
  await userEvent.click(screen.getByRole("menuitem", { name: "Optimiser…" }));
  // With the focus nowhere, where the canvas listens too.
  act(() => (document.activeElement as HTMLElement).blur());

  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(paste, { clipboardData: { getData: () => planText(outpost) } });
  act(() => void document.body.dispatchEvent(paste));
  for (const keys of ["{Delete}", "{Backspace}", "{Control>}z{/Control}"]) {
    await userEvent.keyboard(keys);
    expect(usePlanStore.getState().plan).toBe(outpost);
  }
});

test("drops designs that were made with other multipliers", async () => {
  await open();
  await addProduct();
  await userEvent.click(button("Design the factory"));
  const set = (multipliers: Plan["multipliers"]) =>
    act(() => usePlanStore.getState().update((p) => ({ ...p, multipliers })));
  // The same still.
  set(undefined);
  expect(screen.getByText("Fewest machines")).toBeInTheDocument();
  set({ input: "2" });
  expect(screen.queryByText("Fewest machines")).not.toBeInTheDocument();
  await userEvent.click(button("Design the factory"));
  expect(requests()[1].multipliers).toEqual({ input: "2" });
});

test("starts over with other game data", async () => {
  const dialog = await open();
  await addProduct();
  await userEvent.selectOptions(
    screen.getByLabelText("Add a product"),
    "Copper Ingot",
  );
  await userEvent.click(button("Design the factory"));
  expect(screen.getByText("Fewest machines")).toBeInTheDocument();

  // Closed and open again, still waiting for what the old data have.
  let late: (old: Catalogue) => void = () => {};
  act(() => useOptimiserStore.setState({ catalogue: null }));
  catalogue = () => new Promise((resolve) => (late = resolve));
  act(() => useOptimiserStore.getState().show(true));
  catalogue = async () => ({ ...all, products: ["Iron Ingot", "Iron Plate"] });
  await act(() => useRecipeStore.getState().change("own"));
  await act(async () => late(all));

  // No designs of the old data, nor a product that is gone.
  expect(screen.queryByText("Fewest machines")).not.toBeInTheDocument();
  const { form } = useOptimiserStore.getState();
  expect(form.products.map((p) => p.part)).toEqual(["Iron Ingot"]);
  const choice = within(dialog).getByLabelText("Add a product");
  expect(choice).toHaveTextContent("Iron Plate");
  expect(choice).not.toHaveTextContent("Copper Ingot");
  await userEvent.click(button("Design the factory"));
  expect(requests()).toHaveLength(2);
});

test("shows that it reads a save", async () => {
  await open();
  let finish: (names: string[] | null) => void = () => {};
  unlocked = () => new Promise((resolve) => (finish = resolve));
  await userEvent.click(button("Import from your save…"));
  expect(button("Reading your save…")).toBeDisabled();
  await act(async () => finish(null));
  expect(button("Import from your save…")).toBeEnabled();
});

test("knows what can be sent", () => {
  expect(["1", "0.5", "1 1/5", " 2 "].map(isPositive)).not.toContain(false);
  expect(["", "0", "0/5", "-1", "1/0", "x"].map(isPositive)).not.toContain(
    true,
  );
  expect(["100", "250", "1", "200/3", "500/2"].map(isValidClock)).not.toContain(
    false,
  );
  expect(
    ["", "0", "0.9", "1/2", "251", "300/1"].map(isValidClock),
  ).not.toContain(true);

  const form = {
    ...EMPTY,
    by: "available" as const,
    products: [{ part: "Iron Ingot", perMinute: "1" }],
    available: { "Iron Ore": " 60 ", "Copper Ore": "" },
  };
  expect(isReady(form)).toBe(true);
  expect(isReady({ ...form, available: { "Iron Ore": "x" } })).toBe(false);
  // Water has no end, unless it gets one.
  const raw = ["Iron Ore", "Copper Ore", "Water"];
  expect(toRequest(form, raw, []).available).toEqual([
    { part: "Iron Ore", perMinute: "60" },
    { part: "Water", perMinute: "" },
  ]);
});
