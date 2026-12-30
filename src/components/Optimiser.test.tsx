import { act, fireEvent, render, screen, within } from "@testing-library/react";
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
  evenly,
  isPositive,
  isReady,
  isValidClock,
  PAUSE,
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
      burns: [],
    },
  ],
  machines: "1",
  power: "1.33",
  made: "0",
  net: "-1.33",
  cost: [{ part: "Iron Rod", amount: "5" }],
  plan: outpost,
  flows: { c0: "10" },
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
  power: { "power:Iron Ore": "Coal-Powered Generator" },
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
  await userEvent.click(screen.getByRole("button", { name: "Optimiser" }));
  return screen.getByRole("dialog", { name: "Optimiser" });
}

/** The cells of a line of the comparison, for each design. */
const row = (name: string | RegExp) =>
  within(screen.getByRole("rowheader", { name }).closest("tr")!)
    .getAllByRole("cell")
    .map((cell) => cell.textContent);

const button = (name: string) => screen.getByRole("button", { name });

/** Without starting by itself, for what is not about that. */
const auto = (autoDesign: boolean) =>
  act(() => useSettingsStore.getState().change({ autoDesign }));

/** The first one with this label. */
const picker = (label: string) =>
  screen.getAllByRole("combobox", { name: label })[0];
const options = () =>
  within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((option) => option.textContent);

async function addProduct(name = "Iron Ingot") {
  await userEvent.type(picker("Add a product"), `${name}{Enter}`);
}

test("designs a factory and puts it on the canvas as one step", async () => {
  await open();
  auto(false);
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
      others: false,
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
  expect(row("Iron Ingot")).toEqual(Array(3).fill("0.33 /min"));
  expect(row(/^Iron Ore/)[2]).toBe("10More than there is: 0.5");
  expect(screen.getByText(/^No AWESOME Sink/)).toBeInTheDocument();
  await userEvent.click(button("Recipes (1)"));
  expect(row(/^Iron Ingot ?Smelter$/)).toEqual(Array(3).fill("1 × 33.33%"));

  await userEvent.click(button("Place on the canvas: Least power"));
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
  auto(false);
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
  auto(false);
  await addProduct();
  const outcomes: [Outcome, string][] = [
    [
      { type: "impossible", part: "Iron Ingot", fix: null },
      "Iron Ingot cannot be made with these choices.",
    ],
    [
      { type: "short", percent: "200/3", parts: ["Iron Ore"], fix: null },
      "There is enough for 66.66% of this. These have a limit: Iron Ore.",
    ],
    [
      { type: "unlimited", parts: ["Coal", "Iron Ore"] },
      "it can be made from these alone: Coal, Iron Ore.",
    ],
    [
      { type: "nothing", least: ["1/100"] },
      "Rounded down nothing is left. The least that fits these decimals is 0.01 Iron Ingot /min.",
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

/** The designs stay in sight, but cannot be used. */
const outdated = () => !!screen.getByText("Fewest machines").closest("[inert]");

test("can be stopped, and what comes in late is not shown", async () => {
  await open();
  auto(false);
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
  expect(outdated()).toBe(true);
});

test("leaves the canvas behind it alone", async () => {
  render(<App />);
  await act(async () => {});
  act(() => usePlanStore.getState().update(() => outpost));
  await userEvent.keyboard("{Control>}a{/Control}");
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  // Selected, so there is something to delete.
  expect(screen.getByRole("menuitem", { name: /^Copy/ })).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await userEvent.click(screen.getByRole("button", { name: "Optimiser" }));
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
  auto(false);
  await addProduct();
  await userEvent.click(button("Design the factory"));
  const set = (multipliers: Plan["multipliers"]) =>
    act(() => usePlanStore.getState().update((p) => ({ ...p, multipliers })));
  // The same still.
  set(undefined);
  expect(outdated()).toBe(false);
  set({ input: "2" });
  expect(outdated()).toBe(true);
  await userEvent.click(button("Design the factory"));
  expect(requests()[1].multipliers).toEqual({ input: "2" });
});

test("starts over with other game data", async () => {
  await open();
  auto(false);
  await addProduct();
  await addProduct("Copper Ingot");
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
  expect(form.products[0].share).toBe("100");
  await userEvent.click(picker("Add a product"));
  expect(options()).toEqual([
    "Iron Plate",
    "Power from any fuel",
    "Power from Iron Ore",
  ]);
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
    products: [{ part: "Iron Ingot", perMinute: "", share: "100" }],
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

test("starts by itself when the input pauses, unless that is off", async () => {
  await open();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({
    advanceTimers: (ms) => vi.advanceTimersByTime(ms),
  });
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  try {
    await wait(5000);
    expect(requests()).toHaveLength(0);
    await user.type(picker("Add a product"), "ingot{Enter}");
    await wait(PAUSE - 200);
    const amount = screen.getByLabelText("Copper Ingot: Parts per minute");
    await user.type(amount, "5");
    await wait(PAUSE - 200);
    // The pause starts again with each change.
    expect(requests()).toHaveLength(0);
    await wait(200);
    expect(requests().map((r) => r.products[0].perMinute)).toEqual(["105"]);
    expect(outdated()).toBe(false);
    expect(amount).toHaveFocus();
    // Nothing goes on the canvas by itself.
    expect(usePlanStore.getState().plan.nodes).toEqual([]);

    // Not with half an amount, nor before a resource is entered.
    await user.type(amount, "/");
    await wait(5000);
    await user.click(screen.getByRole("radio", { name: /^From available/ }));
    await wait(5000);
    expect(requests()).toHaveLength(1);
    expect(outdated()).toBe(true);
    // What is overtaken does not come through.
    let finish: (outcome: Outcome) => void = () => {};
    answer = () => new Promise((resolve) => (finish = resolve));
    const ore = screen.getByLabelText("Iron Ore: Parts per minute");
    await user.type(ore, "48");
    await wait(PAUSE);
    expect(requests()).toHaveLength(2);
    await user.type(ore, "0");
    await act(async () => finish({ type: "unlimited", parts: [] }));
    expect(outdated()).toBe(true);
    answer = async () => designs;
    await wait(PAUSE);
    expect(requests()[2].available?.[0].perMinute).toBe("480");
    expect(outdated()).toBe(false);

    await user.click(screen.getByLabelText(/^Design by itself/));
    expect(useSettingsStore.getState().settings.autoDesign).toBe(false);
    await user.type(ore, "0");
    await wait(5000);
    expect(requests()).toHaveLength(3);
    await user.click(screen.getByLabelText(/^Design by itself/));
    await wait(PAUSE);
    expect(requests()).toHaveLength(4);

    // Not behind a dialog that is closed.
    await user.type(ore, "0");
    await user.click(button("Close"));
    await wait(5000);
    expect(requests()).toHaveLength(4);
  } finally {
    vi.useRealTimers();
  }
});

test("shares what there is, without what is avoided", async () => {
  await open();
  auto(false);
  await userEvent.click(screen.getByRole("radio", { name: /^From available/ }));
  await addProduct();
  await addProduct("Copper Ingot");
  const share = (part: string) =>
    screen.getByLabelText(
      `${part}: ${part.endsWith("Ingot") ? "Share in %" : "Parts per minute"}`,
    );
  expect(share("Iron Ingot")).toHaveValue("50");
  expect(screen.queryByText(/^This adds up to/)).not.toBeInTheDocument();
  await userEvent.type(share("Iron Ingot"), "{Backspace}{Backspace}75");
  expect(screen.getByText(/^This adds up to 125%/)).toBeInTheDocument();
  expect(share("Copper Ingot")).toHaveValue("50");

  await userEvent.type(share("Iron Ore"), "480");
  await userEvent.type(share("Copper Ore"), "x");
  await userEvent.click(screen.getByLabelText(/^All other resources/));
  expect(share("Water")).toHaveAttribute("placeholder", "∞");
  expect(button("Design the factory")).toBeDisabled();
  const [avoid] = screen.getAllByRole("combobox", { name: "Add a part" });
  await userEvent.type(avoid, "copper ore{Enter}");
  expect(
    screen.queryByLabelText("Copper Ore: Parts per minute"),
  ).not.toBeInTheDocument();
  await userEvent.click(button("Design the factory"));
  expect(requests()[0]).toMatchObject({
    products: [
      { part: "Iron Ingot", perMinute: "75" },
      { part: "Copper Ingot", perMinute: "50" },
    ],
    available: [
      { part: "Iron Ore", perMinute: "480" },
      { part: "Water", perMinute: "" },
    ],
    others: true,
    avoid: ["Copper Ore"],
  });

  await userEvent.click(button("Delete: Copper Ingot"));
  expect(share("Iron Ingot")).toHaveValue("100");
  const products = (count: number) =>
    evenly(Array.from({ length: count }, () => ({ part: "", perMinute: "" })));
  expect(products(3).map((p) => p.share)).toEqual(Array(3).fill("33 1/3"));
  expect(products(7)[0].share).toBe("14 2/7");
});

test("does what it advises", async () => {
  await open();
  auto(false);
  await addProduct();
  act(() =>
    useOptimiserStore.getState().change({
      by: "available",
      available: { "Copper Ore": "30", Coal: "x" },
      elsewhere: [{ part: "Screw", perMinute: "1" }],
      avoid: ["Coal", "Wire"],
      maxTier: 3,
    }),
  );
  answer = async () => ({
    type: "impossible",
    part: "Iron Ingot",
    fix: {
      changes: [
        { type: "supply", name: "Screw", perMinute: "15" },
        { type: "avoided", name: "Coal", perMinute: "5" },
        { type: "tier", name: 5, perMinute: null },
        { type: "alternate", name: "Pure Iron Ingot", perMinute: null },
        { type: "resource", name: "Iron Ore", perMinute: "40/3" },
      ],
      makes: [{ part: "Iron Ingot", perMinute: "20" }],
    },
  });
  await userEvent.click(button("Design the factory"));
  const advice = screen.getByRole("alert");
  for (const text of [
    "Bring in from elsewhere, in total: Screws, 15 /min",
    "No longer avoid: Coal, 5 /min",
    "Raise the highest tier to: 5",
    "Unlock the alternate recipe: Pure Iron Ingot",
    "Add to the resources: Iron Ore, 13.33 /min",
    "With this you make 20 Iron Ingot /min.",
  ]) {
    expect(advice).toHaveTextContent(text);
  }
  answer = async () => designs;
  await userEvent.click(button("Change this and design"));
  expect(requests()).toHaveLength(2);
  expect(requests()[1]).toMatchObject({
    available: [
      { part: "Iron Ore", perMinute: "40/3" },
      { part: "Copper Ore", perMinute: "30" },
      { part: "Water", perMinute: "" },
    ],
    elsewhere: [{ part: "Screw", perMinute: "15" }],
    avoid: ["Wire"],
    alternates: ["Pure Iron Ingot"],
    maxTier: 5,
  });
  // Nobody could see that, and it is on the list again.
  expect(useOptimiserStore.getState().form.available).not.toHaveProperty(
    "Coal",
  );
  expect(outdated()).toBe(false);
  expect(screen.getByRole("dialog", { name: "Optimiser" })).toHaveFocus();
});

test("finds a part by typing, with the keyboard or the mouse", async () => {
  const dialog = await open();
  auto(false);
  const field = picker("Add a product");
  // What starts with it goes first.
  await userEvent.type(field, "i");
  expect(options()).toEqual([
    "Iron Ingot",
    "Copper Ingot",
    "Power from Iron Ore",
  ]);
  await userEvent.clear(field);
  await userEvent.type(field, "INGOT");
  expect(options()).toEqual(["Copper Ingot", "Iron Ingot"]);
  await userEvent.keyboard("{ArrowDown}");
  expect(field).toHaveAttribute(
    "aria-activedescendant",
    within(screen.getByRole("listbox")).getByRole("option", { selected: true })
      .id,
  );
  await userEvent.keyboard("{Enter}");
  const chosen = () =>
    useOptimiserStore.getState().form.products.map((p) => p.part);
  expect(chosen()).toEqual(["Iron Ingot"]);
  expect(field).toHaveValue("");
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

  await userEvent.type(field, "xyz");
  expect(screen.getByText("No parts match.")).toBeInTheDocument();
  await userEvent.keyboard("{Enter}");
  // The list can be scrolled with its bar, without losing the focus.
  expect(fireEvent.mouseDown(screen.getByRole("listbox"))).toBe(false);
  // The first Escape is for the list only: the field does not clear itself.
  expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(false);
  expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  expect(dialog).toBeInTheDocument();
  await userEvent.clear(field);
  await userEvent.click(screen.getByRole("option", { name: "Copper Ingot" }));
  expect(chosen()).toEqual(["Iron Ingot", "Copper Ingot"]);
  await userEvent.keyboard("{Escape}");
  expect(dialog).not.toBeInTheDocument();
});

const extractor = (name: string, capacities: string[]) => ({
  name,
  multi: true,
  showPpm: false,
  autoRound: false,
  defaultMax: null,
  variants: [1, 3].map((mark) => ({
    name: `${name} Mk.${mark}`,
    default: mark === 1,
    ratio: mark === 1 ? "60" : "240",
    overclock: true,
    shards: 0,
    boost: "1/2",
  })),
  capacities: capacities.map((capacity) => ({
    name: capacity,
    default: capacity === "Normal",
    ratio: capacity === "Pure" ? "2" : "1",
    color: null,
  })),
});

test("compares the designs, and counts the miners", async () => {
  await open();
  auto(false);
  act(() =>
    useRecipeStore.setState({
      list: {
        ...list,
        machines: [extractor("Miner", ["Normal", "Pure"])],
        recipes: [
          ...list.recipes,
          {
            ...recipe("Iron Ore", "", "Iron Ore"),
            machine: "Miner",
            inputs: [],
            outputs: [{ part: "Iron Ore", perMinute: "1" }],
          },
        ],
      },
    }),
  );
  await addProduct();
  answer = async () => ({
    type: "designs",
    designs: (["resources", "machines", "power"] as const).map((goal, i) => ({
      ...design,
      goal,
      machines: ["9", "4", "4"][i],
      supplied:
        i === 2
          ? []
          : [
              {
                part: "Iron Ore",
                perMinute: ["480", "90"][i],
                over: "0",
                raw: true,
              },
            ],
    })),
  });
  await userEvent.click(button("Design the factory"));
  expect(row("Machines")).toEqual(["9", "4 (lowest)", "4 (lowest)"]);
  // All the same, so none stands out.
  expect(row(/^Power used/)).toEqual(Array(3).fill("1.33 MW"));
  expect(row(/^Iron Ore ?Miner Mk\.1, normal nodes$/)).toEqual([
    "4808× · Mk.4",
    "902×, last at 50% · Mk.2",
    "0 (lowest)",
  ]);

  await userEvent.selectOptions(
    screen.getByLabelText("Miner: Variant"),
    "Miner Mk.3",
  );
  expect(row(/^Iron Ore ?Miner Mk\.3, normal nodes$/)[0]).toBe("4802× · Mk.4");
  await userEvent.selectOptions(
    screen.getByLabelText("Miner: Capacity"),
    "Pure",
  );
  expect(row(/^Iron Ore ?Miner Mk\.3, pure nodes$/)).toEqual([
    "4801× · Mk.4",
    "901× at 18.75% · Mk.2",
    "0 (lowest)",
  ]);
  // Remembered, and it is not another design.
  expect(useSettingsStore.getState().settings.extraction).toEqual({
    Miner: { machine: "Miner Mk.3", capacity: "Pure" },
  });
  expect(outdated()).toBe(false);
});

test("counts miners only for what is mined", async () => {
  await open();
  auto(false);
  await addProduct();
  const recipes = [
    {
      ...recipe("Iron Ore", "", "Iron Ore"),
      machine: "Miner",
      inputs: [],
      outputs: [{ part: "Iron Ore", perMinute: "1" }],
    },
  ];
  const machines = [extractor("Miner", ["Normal", "Pure"])];
  act(() => useRecipeStore.setState({ list: { ...list, machines, recipes } }));
  act(() =>
    useOptimiserStore.setState({
      outcome: {
        type: "designs",
        designs: [
          {
            ...design,
            goal: "resources",
            supplied: [
              { part: "Iron Ore", perMinute: "350", over: "0", raw: true },
              { part: "Iron Ore", perMinute: "100", over: "0", raw: false },
            ],
          },
        ],
      },
    }),
  );
  expect(row(/^Iron Ore ?Miner/)).toEqual(["3506×, last at 83.33% · Mk.4"]);
  expect(row(/^Iron Ore ?Made elsewhere$/)).toEqual(["100"]);
});

test("makes power, with the generators for it", async () => {
  await open();
  auto(false);
  await userEvent.type(picker("Add a product"), "power from iron{Enter}");
  const amount = screen.getByLabelText("Power from Iron Ore: MW");
  expect(amount).toHaveValue("1000");
  answer = async () => ({
    type: "designs",
    designs: [
      {
        ...design,
        goal: "resources",
        products: [{ part: "power:Iron Ore", perMinute: "1000" }],
        made: "1000",
        net: "998.67",
        recipes: [
          {
            ...design.recipes[0],
            recipe: "Coal Generator",
            machine: "Coal-Powered Generator",
            count: "14",
            burns: [{ part: "Iron Ore", perMinute: "200" }],
          },
        ],
      },
    ],
  });
  await userEvent.click(button("Design the factory"));
  expect(requests()[0].products).toEqual([
    { part: "power:Iron Ore", perMinute: "1000" },
  ]);
  expect(row("Power from Iron Ore")).toEqual(["1,000 MW"]);
  expect(row("Power left over")).toEqual(["998.67 MW"]);
  expect(row("Power made")).toEqual(["1,000 MW"]);
  expect(row(/^Coal-Powered Generator/)).toEqual([
    "14 × 33.33%200 /min Iron Ore",
  ]);
  // Generators are not among the recipes too.
  expect(screen.queryByRole("button", { name: /^Recipes/ })).toBeNull();
});

test("says so when it makes more power than needed", async () => {
  await open();
  auto(false);
  // It is on the list by the name that the help gives.
  await userEvent.type(picker("Add a product"), "Power from any fuel{Enter}");
  expect(
    screen.getByText(/For electricity, add “Power from any fuel”/),
  ).toBeInTheDocument();
  answer = async () => ({
    type: "designs",
    designs: (["resources", "machines"] as const).map((goal, i) => ({
      ...design,
      goal,
      products: [
        { part: "Iron Ingot", perMinute: "320" },
        { part: "power", perMinute: "200" },
        { part: "power:Iron Ore", perMinute: "120" },
      ],
      made: ["320", "4000/3"][i],
    })),
  });
  await userEvent.click(button("Design the factory"));
  expect(row("Power made")).toEqual([
    "320 MW",
    "1,333.33 MWmore than the 320 MW needed",
  ]);
});

test("asks again before it deletes another setup", async () => {
  await open();
  auto(false);
  for (const name of ["A", "B  b"]) {
    act(() => useOptimiserStore.getState().keep(name));
  }
  const field = screen.getByLabelText("Name of this setup");
  const choose = screen.getByLabelText("Open a saved setup");
  // Without blur, as WebKit does not focus a button that is clicked.
  const press = (name: string) => fireEvent.click(button(name));
  const type = (value: string) =>
    fireEvent.change(field, { target: { value } });

  type("A");
  press("Delete this setup");
  expect(button("Really delete?")).toBeInTheDocument();
  type("B  b");
  press("Delete this setup");
  expect(button("Really delete?")).toBeInTheDocument();
  fireEvent.change(choose, { target: { value: "A" } });
  press("Delete this setup");
  press("Overwrite");
  expect(button("Delete this setup")).toBeInTheDocument();
  expect(useSettingsStore.getState().settings.setups).toHaveLength(2);

  // By its exact name, also with two spaces.
  await userEvent.selectOptions(
    choose,
    screen.getByRole("option", { name: "B b" }),
  );
  expect(field).toHaveValue("B  b");
  expect(button("Delete this setup")).toBeInTheDocument();
});

test("only the button stops it, not Enter in a field", async () => {
  await open();
  auto(false);
  await addProduct();
  let finish: (outcome: Outcome) => void = () => {};
  answer = () => new Promise((resolve) => (finish = resolve));
  act(() => void useOptimiserStore.getState().run(true));
  const amount = screen.getByLabelText("Iron Ingot: Parts per minute");
  await userEvent.type(amount, "{Enter}");
  expect(invoke).not.toHaveBeenCalledWith("optimise_stop");
  await act(async () => finish(designs));
  expect(screen.getByText("Fewest machines")).toBeInTheDocument();
  await userEvent.type(amount, "{Enter}");
  expect(requests()).toHaveLength(2);

  await userEvent.click(button("Stop"));
  expect(invoke).toHaveBeenCalledWith("optimise_stop");
  // Nor does stopping start it again.
  expect(requests()).toHaveLength(2);
  expect(button("Design the factory")).toHaveFocus();
});

test("keeps setups", async () => {
  await open();
  auto(false);
  await addProduct();
  const name = screen.getByLabelText("Name of this setup");
  const saved = () =>
    useSettingsStore
      .getState()
      .settings.setups.map((s) => [s.name, s.form.products.length]);
  expect(button("Save")).toBeDisabled();
  await userEvent.type(name, " Iron {Enter}");
  expect(saved()).toEqual([["Iron", 1]]);
  // The form around it did not start.
  expect(requests()).toHaveLength(0);

  await addProduct("Copper Ingot");
  await userEvent.click(button("Overwrite"));
  expect(saved()).toEqual([["Iron", 2]]);
  await userEvent.type(name, "2");
  await userEvent.click(button("Delete: Copper Ingot"));
  await userEvent.click(button("Save"));
  expect(saved()).toEqual([
    ["Iron", 2],
    ["Iron 2", 1],
  ]);

  await userEvent.selectOptions(
    screen.getByLabelText("Open a saved setup"),
    "Iron",
  );
  expect(useOptimiserStore.getState().form.products).toHaveLength(2);
  expect(name).toHaveValue("Iron");
  await userEvent.click(button("Delete this setup"));
  expect(saved()).toHaveLength(2);
  await userEvent.click(button("Really delete?"));
  expect(saved()).toEqual([["Iron 2", 1]]);
  // What is filled in stays.
  expect(useOptimiserStore.getState().form.products).toHaveLength(2);
});
