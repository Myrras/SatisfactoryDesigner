import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";

import App from "./App";
import {
  connect,
  emptyPlan,
  removeNodes,
  specialKind,
} from "./plan/operations";
import { boxOf } from "./lib/view";
import type { RecipeList, Remark } from "./ipc/types";
import type { CalcResult, NodeKind, Plan, Issue } from "./plan/types";
import { MOVE, usePlanStore } from "./state/planStore";
import { useDrawStore } from "./state/drawStore";
import { useFileStore } from "./state/fileStore";
import { useRecipeStore } from "./state/recipeStore";
import { DEFAULTS, useSettingsStore } from "./state/settingsStore";
import { useShareStore } from "./state/shareStore";
import { useOptimiserStore } from "./state/optimiserStore";
import { planText } from "./plan/clipboard";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  convertFileSrc: (path: string) => `asset://${path}`,
}));
/** Chooses an item of the macOS Edit menu. */
let editMenu: (action: string) => void;
vi.mock("@tauri-apps/api/event", () => ({
  listen: (_: string, run: (event: { payload: string }) => void) => {
    editMenu = (payload) => act(() => run({ payload }));
    return Promise.resolve(() => {});
  },
}));
vi.mock("./lib/log", () => ({ logErr: vi.fn() }));
// jsdom draws nothing.
vi.mock("./lib/picture", () => ({
  picture: async () => new Blob(["PNG"]),
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.1.0" }));
/** What GitHub answers; offline if nothing. */
let release: string | null;
const github = vi.fn(async () => {
  if (!release) throw new TypeError("offline");
  return new Response(JSON.stringify({ tag_name: release }));
});
vi.stubGlobal("fetch", github);

const recipe = (name: string, inputs: string[], outputs: string[]) => ({
  name,
  machine: "Press",
  machineIcon: "Press",
  alternate: name === "Thin Plate",
  inputs: inputs.map((part) => ({ part, perMinute: "50/3" })),
  outputs: outputs.map((part) => ({ part, perMinute: "25/12" })),
});
const recipes = [
  recipe("Ore", [], ["Ore"]),
  recipe("Iron Plate", ["Ore"], ["Plate"]),
  recipe("Thin Plate", ["Ore"], ["Plate"]),
];

const machines = [
  {
    name: "Press",
    multi: false,
    showPpm: false,
    autoRound: false,
    defaultMax: null,
    variants: [
      {
        name: "Press",
        default: true,
        ratio: "1",
        overclock: true,
        shards: 2,
        boost: "1/2",
      },
    ],
    capacities: [],
  },
];

/** What the backend's current file holds. */
let stored: Plan | null;
let damaged: { kind: string; keptAs: string } | null;
let remarks: Remark[];
let checkUpdates: boolean;

/** What the backend calculates. */
let numbers: CalcResult;
const noNumbers = {
  values: {},
  flows: {},
  ports: {},
  stored: {},
  clocks: {},
  issues: [],
};

/** Which game data the backend uses, and what loading others gives. */
let gameData: RecipeList["gameData"];
let loading: () => Promise<RecipeList | null>;
const recipeList = (all = recipes): RecipeList => ({
  iconDir: "/icons/",
  recipes: all,
  machines,
  fluids: ["Water"],
  gameData,
  fingerprint: "",
});

const backend = async (
  command: string,
  args?: { plan: Plan; code: string },
) => {
  if (command === "settings_load") return { ...DEFAULTS, checkUpdates };
  if (command === "recipe_list") return recipeList();
  if (command === "game_data_load") return loading();
  if (command === "game_data_reset") {
    gameData = { source: "builtIn" };
    return recipeList();
  }
  if (command === "plan_calculate") return numbers;
  if (command === "plan_load") return { plan: stored, damaged };
  if (command === "plan_save") stored = args!.plan;
  if (command === "plan_import") {
    return { plan: oreAndPlate, remarks };
  }
  if (command === "backup_list") return [{ name: "1.sfdesign", savedAt: 0 }];
  if (command === "backup_read") return stored;
  return null;
};
const calls = (command: string) =>
  invoke.mock.calls.filter(([name]) => name === command);

beforeEach(() => {
  stored = null;
  gameData = { source: "builtIn" };
  remarks = [];
  damaged = null;
  checkUpdates = false;
  release = null;
  github.mockClear();
  numbers = noNumbers;
  useSettingsStore.setState(useSettingsStore.getInitialState());
  useRecipeStore.setState({ list: null, error: null });
  useFileStore.setState(useFileStore.getInitialState());
  usePlanStore.setState(usePlanStore.getInitialState());
  useShareStore.setState(useShareStore.getInitialState());
  useDrawStore.setState(useDrawStore.getInitialState());
  invoke.mockReset();
  invoke.mockImplementation(backend);
});

const node = (id: string, kind: NodeKind) => ({
  id,
  parent: null,
  x: 0,
  y: 0,
  limit: "",
  kind,
});
const oreAndPlate: Plan = {
  ...emptyPlan,
  nodes: [
    node("ore", { type: "recipe", recipe: "Ore" }),
    node("plate", { type: "recipe", recipe: "Iron Plate" }),
  ],
};

async function canvas() {
  const view = render(<App />);
  await act(async () => {});
  return view.container.querySelector(".react-flow__pane")!;
}

const rightClick = (target: Element) => {
  fireEvent.pointerDown(target, { button: 2 });
  fireEvent.contextMenu(target);
  fireEvent.pointerUp(target, { button: 2 });
};

test("places a recipe from the searchable chooser", async () => {
  const pane = await canvas();
  fireEvent.doubleClick(pane);
  expect(screen.getByRole("dialog", { name: "Add machine" })).toBeVisible();
  expect(screen.getByRole("searchbox")).toHaveFocus();
  expect(screen.getAllByText("alternate")).toHaveLength(1);
  expect(
    screen
      .getAllByRole("listitem")
      .filter((item) => item.textContent === "16.67/min Ore"),
  ).toHaveLength(2);

  await userEvent.keyboard("thin");
  expect(screen.queryByText("Iron Plate")).not.toBeInTheDocument();
  await userEvent.tab();
  await userEvent.keyboard("{Enter}");

  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(usePlanStore.getState().plan.nodes).toMatchObject([
    { kind: { type: "recipe", recipe: "Thin Plate" }, limit: "" },
  ]);
  expect(screen.getByLabelText("Limit: Thin Plate")).toBeInTheDocument();
});

test("opens on right click, closes on Escape and places a special node", async () => {
  const pane = await canvas();
  rightClick(pane);
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

  rightClick(pane);
  await userEvent.click(screen.getByRole("button", { name: "Splurger" }));
  expect(usePlanStore.getState().plan.nodes).toMatchObject([
    { kind: specialKind("splurger") },
  ]);
  expect(screen.getByAltText("Input Any part")).toBeInTheDocument();
});

test("keeps an invalid limit and marks it", async () => {
  stored = oreAndPlate;
  await canvas();
  const field = screen.getByLabelText("Limit: Iron Plate");
  await userEvent.type(field, "1/0");
  expect(field).toHaveValue("1/0");
  expect(field).toHaveAttribute("aria-invalid", "true");
  await userEvent.type(field, "{Backspace}2");
  expect(field).toHaveAttribute("aria-invalid", "false");
  expect(usePlanStore.getState().plan.nodes[1].limit).toBe("1/2");
});

test("shows a connection made through the store", async () => {
  stored = oreAndPlate;
  numbers = {
    ...noNumbers,
    values: { ore: null },
    ports: { "ore:out:0": "3200/2", "plate:in:0": "50/3" },
  };
  await canvas();
  expect(screen.getByText("?")).toBeInTheDocument();
  // Exact, and what an open port stands for.
  expect(screen.getByText("1,600").title).toMatch(/^3200\/2\nThe numbers/);
  expect(screen.getByText("16.67")).toBeInTheDocument();

  const list = useRecipeStore.getState().list!;
  const byName = new Map(list.recipes.map((r) => [r.name, r]));
  act(() =>
    usePlanStore
      .getState()
      .update((plan) =>
        connect(
          plan,
          byName,
          "c",
          { node: "ore", port: 0 },
          { node: "plate", port: 0 },
        ),
      ),
  );
  expect(screen.queryByText("1,600")).not.toBeInTheDocument();
  expect(screen.queryByText("16.67")).not.toBeInTheDocument();
});

test("deletes a machine from its menu and the selection by key", async () => {
  stored = oreAndPlate;
  await canvas();
  // fireEvent on the canvas: d3 needs a `view` that user-event leaves out.
  fireEvent.doubleClick(screen.getByAltText("Ore"));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  expect(usePlanStore.getState().plan.nodes.map((n) => n.id)).toEqual([
    "plate",
  ]);

  fireEvent.click(screen.getByAltText("Iron Plate"));
  await userEvent.click(screen.getByLabelText("Limit: Iron Plate"));
  await userEvent.keyboard("{Backspace}");
  expect(usePlanStore.getState().plan.nodes).toHaveLength(1);

  fireEvent.click(screen.getByAltText("Iron Plate"));
  act(() => screen.getByLabelText("Limit: Iron Plate").blur());
  await userEvent.keyboard("{Delete}");
  await act(async () => {});
  expect(usePlanStore.getState().plan.nodes).toEqual([]);
});

const planNow = () => usePlanStore.getState().plan;

function clipboard(type: "copy" | "cut" | "paste", target: Element, text = "") {
  const data = { text };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    clipboardData: {
      setData: (_: string, value: string) => (data.text = value),
      getData: () => data.text,
    },
  });
  act(() => void target.dispatchEvent(event));
  return data.text;
}

test("makes one undo step of typing in a limit field", async () => {
  stored = oreAndPlate;
  await canvas();
  const field = screen.getByLabelText("Limit: Iron Plate");
  await userEvent.type(field, "12");
  await userEvent.tab();
  await userEvent.type(field, "3");
  await userEvent.tab();

  await userEvent.keyboard("{Control>}z{/Control}");
  expect(field).toHaveValue("12");
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(field).toHaveValue("");
  await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  expect(field).toHaveValue("12");
  await userEvent.keyboard("{Control>}y{/Control}");
  expect(field).toHaveValue("123");
});

// d3 needs a `view`, which jsdom refuses in the event's options.
function mouse(
  type: "mouseDown" | "mouseMove" | "mouseUp",
  target: Element | Window,
  clientX: number,
) {
  const event = createEvent[type](target, { clientX });
  Object.defineProperty(event, "view", { value: window });
  fireEvent(target, event);
}

test("makes one undo step of a drag of the selection", async () => {
  stored = oreAndPlate;
  await canvas();
  await userEvent.keyboard("{Control>}a{/Control}");
  mouse("mouseDown", screen.getByAltText("Ore"), 0);
  for (const x of [20, 40, 60]) mouse("mouseMove", window, x);
  mouse("mouseUp", window, 60);

  expect(planNow().nodes.map((n) => n.x > 0)).toEqual([true, true]);
  expect(usePlanStore.getState().past).toHaveLength(1);
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(planNow()).toEqual(oreAndPlate);
  // Sent to the backend when the drag ended, not during it.
  expect(calls("plan_sync")).toHaveLength(2);
});

test("drops a machine where it was dragged, whatever comes in meanwhile", async () => {
  /** Of the machine that is dragged, and how far the canvas is spread. */
  const drag = async (meanwhile: () => void) => {
    stored = { ...oreAndPlate, nodes: [{ ...oreAndPlate.nodes[0], x: 100 }] };
    usePlanStore.setState(usePlanStore.getInitialState());
    useFileStore.setState(useFileStore.getInitialState());
    const { unmount } = render(<App />);
    await act(async () => {});
    mouse("mouseDown", screen.getByAltText("Ore"), 0);
    for (const x of [20, 40, 60]) mouse("mouseMove", window, x);
    act(meanwhile);
    mouse("mouseMove", window, 80);
    mouse("mouseUp", window, 80);
    const [{ x, y }] = planNow().nodes;
    const at =
      document.querySelector<HTMLElement>('[data-id="ore"]')!.style.transform;
    unmount();
    return { place: { x, y }, at };
  };
  const alone = await drag(() => {});
  // Two of a friend, against each other: these need the canvas to spread.
  const joined = await drag(() =>
    usePlanStore.getState().update((plan) => ({
      ...plan,
      nodes: [
        ...plan.nodes,
        { ...oreAndPlate.nodes[1], id: "a", x: 500, y: 500 },
        { ...oreAndPlate.nodes[1], id: "b", x: 596, y: 500 },
      ],
    })),
  );
  expect(alone.place.x).toBeGreaterThan(100);
  expect(joined.place).toEqual(alone.place);
  // After the drop it does.
  expect(joined.at).not.toBe(alone.at);
});

test("moves a machine off the grid along one axis only with the arrow keys", async () => {
  const [ore] = oreAndPlate.nodes;
  const spots = [0.1, 7.3, 33.337, 512.9, -101.7].flatMap((x) =>
    [0.2, 11.13, 77.7].map((y) => ({ x, y })),
  );
  // Two against each other spread the canvas, so that places are rounded.
  const plate = { ...oreAndPlate.nodes[1], x: 2000, y: 2000 };
  stored = {
    ...oreAndPlate,
    nodes: [
      ...spots.map((at, i) => ({ ...ore, ...at, id: `n${i}` })),
      plate,
      { ...plate, id: "beside", x: 2101 },
    ],
  };
  await canvas();
  act(() =>
    useSettingsStore
      .getState()
      .change({ machineGrid: { on: true, x: 10, y: 10 } }),
  );
  for (const [i, { x, y }] of spots.entries()) {
    const element = document.querySelector<HTMLElement>(`[data-id="n${i}"]`)!;
    fireEvent.keyDown(element, { key: "Enter" });
    fireEvent.keyDown(element, { key: "ArrowRight" });
    const now = planNow().nodes[i];
    expect(now.x).toBeGreaterThan(x);
    expect(now.y).toBe(y);
    fireEvent.keyDown(element, { key: "Escape" });
  }
});

test("leaves keys and the clipboard alone in a text field", async () => {
  stored = oreAndPlate;
  await canvas();
  const field = screen.getByLabelText("Limit: Iron Plate");
  await userEvent.type(field, "2");
  const key = (k: string) =>
    fireEvent.keyDown(field, { key: k, ctrlKey: true });
  // `true`: nobody called preventDefault.
  expect(["z", "y", "a", "c", "x", "v"].map(key)).not.toContain(false);
  expect(field).toHaveValue("2");
  expect(clipboard("copy", field, "kept")).toBe("kept");
  clipboard("paste", field, "1");
  expect(planNow().nodes).toHaveLength(2);
  // Only the machine that was clicked, not all of them.
  expect(document.querySelectorAll(".react-flow__node.selected")).toHaveLength(
    1,
  );
});

test("copies, pastes and cuts the selection", async () => {
  stored = oreAndPlate;
  const pane = await canvas();
  await userEvent.keyboard("{Control>}a{/Control}");
  expect(document.querySelectorAll(".react-flow__node.selected")).toHaveLength(
    2,
  );
  const text = clipboard("copy", document.body);

  clipboard("paste", pane, text);
  expect(planNow().nodes).toHaveLength(4);
  expect(new Set(planNow().nodes.map((n) => n.id)).size).toBe(4);
  // The copies are the new selection.
  const copy = planNow().nodes[2].id;
  expect(clipboard("cut", document.body)).toContain(copy);
  expect(planNow()).toEqual(oreAndPlate);

  clipboard("paste", pane, "not ours");
  expect(planNow()).toEqual(oreAndPlate);
});

test("undoes, redoes and selects from the macOS Edit menu", async () => {
  stored = oreAndPlate;
  await canvas();
  const selected = () =>
    document.querySelectorAll(".react-flow__node.selected").length;
  editMenu("selectAll");
  expect(selected()).toBe(2);
  await userEvent.keyboard("{Delete}");
  await act(async () => {});
  expect(planNow().nodes).toEqual([]);
  editMenu("undo");
  expect(planNow().nodes).toHaveLength(2);
  editMenu("redo");
  expect(planNow().nodes).toEqual([]);
  editMenu("undo");

  // In a field they are about its text; jsdom has no `execCommand`.
  const inText = vi.fn();
  Object.assign(document, { execCommand: inText });
  act(() => screen.getByLabelText("Limit: Iron Plate").focus());
  for (const action of ["undo", "redo", "selectAll"]) editMenu(action);
  expect(inText.mock.calls).toEqual([["undo"], ["redo"], ["selectAll"]]);
  expect(planNow().nodes).toHaveLength(2);
  Reflect.deleteProperty(document, "execCommand");
});

test("keeps the clipboard if there is nothing to copy", async () => {
  stored = oreAndPlate;
  await canvas();
  // `false`: preventDefault was called, so the key stops here.
  const key = (k: string) =>
    fireEvent.keyDown(document.body, { key: k, ctrlKey: true });
  // jsdom has no `execCommand`.
  const native = vi.fn(() => true);
  Object.assign(document, { execCommand: native });
  expect(["c", "x"].map(key)).toEqual([false, false]);
  ["copy", "cut"].forEach((action) => editMenu(action));
  expect(native).not.toHaveBeenCalled();
  await userEvent.keyboard("{Control>}a{/Control}");
  expect(["c", "x"].map(key)).toEqual([true, true]);
  ["copy", "cut"].forEach((action) => editMenu(action));
  expect(native.mock.calls).toEqual([["copy"], ["copy"]]);
  expect(planNow().nodes).toEqual([]);
  Reflect.deleteProperty(document, "execCommand");
});

test("shows why the data could not be loaded", async () => {
  invoke.mockRejectedValue({
    kind: "invalidData",
    message: "no recipe",
  });
  render(<App />);
  expect(await screen.findByRole("alert")).toHaveTextContent("no recipe");
});

const menu = async (item: string) => {
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: item }));
};

test("writes nothing by itself, then saves on demand and every 5 minutes", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stored = oreAndPlate;
  const pane = await canvas();
  await act(() => vi.advanceTimersByTimeAsync(5 * 60 * 1000));
  expect([...calls("plan_sync"), ...calls("plan_save")]).toEqual([]);

  fireEvent.doubleClick(pane);
  fireEvent.click(screen.getByRole("button", { name: "Splurger" }));
  expect(calls("plan_sync")).toHaveLength(1);
  await act(() => vi.advanceTimersByTimeAsync(5 * 60 * 1000));
  await act(() => vi.advanceTimersByTimeAsync(5 * 60 * 1000));
  expect(calls("plan_save")).toHaveLength(1);
  expect(stored.nodes).toHaveLength(3);

  act(() => usePlanStore.getState().undo());
  fireEvent.keyDown(document.body, { key: "s", ctrlKey: true });
  await act(async () => {});
  expect(stored.nodes).toHaveLength(2);
  vi.useRealTimers();
});

test("shows why a save failed", async () => {
  stored = oreAndPlate;
  invoke.mockImplementation((command, args) =>
    command === "plan_save"
      ? Promise.reject({ kind: "io", message: "disk full" })
      : backend(command, args),
  );
  await canvas();
  act(() => usePlanStore.getState().update(() => emptyPlan));
  await menu("Save");
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Could not save: disk full",
  );
});

test("reports a damaged file and offers the backups", async () => {
  damaged = { kind: "newerVersion", keptAs: "/data/damaged-1.sfdesign" };
  await canvas();
  expect(screen.getByRole("alert")).toHaveTextContent(
    /newer, version of the app\. It is kept as .*damaged-1\.sfdesign/,
  );
  stored = oreAndPlate;
  await userEvent.click(screen.getByRole("button", { name: "Show backups" }));
  await userEvent.click(
    screen.getByRole("menuitem", { name: new Date(0).toLocaleString() }),
  );
  expect(planNow()).toEqual(oreAndPlate);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

test("does not show a canvas, or write, if the file cannot be read", async () => {
  invoke.mockImplementation((command, args) =>
    command === "plan_load"
      ? Promise.reject({ kind: "io", message: "denied" })
      : backend(command, args),
  );
  await canvas().catch(() => {});
  expect(screen.getByRole("alert")).toHaveTextContent("denied");
  expect(screen.queryByRole("button", { name: "Menu" })).toBeNull();
  expect(calls("plan_save")).toEqual([]);
});

test("imports a file as a step that can be undone", async () => {
  await canvas();
  await menu("Import file…");
  expect(planNow()).toEqual(oreAndPlate);
  await menu("Undo");
  expect(planNow()).toEqual(emptyPlan);
});

test("sums up an import, with what could not come along", async () => {
  remarks = [{ code: "unknownKey", detail: "Purity", count: 2 }];
  await canvas();
  await menu("Import file…");
  const summary = screen.getByRole("alert");
  expect(summary).toHaveTextContent("Imported: 2 machines, 0 outposts");
  expect(summary).toHaveTextContent("Unknown setting, left out: Purity (×2)");
});

test("shows an unknown recipe's ports and a container's variant", async () => {
  stored = {
    ...emptyPlan,
    nodes: [
      node("odd", { type: "recipe", recipe: "Gadget" }),
      {
        ...node("store", { type: "storage", mode: "partiallyFull" }),
        machine: "Industrial Storage Container",
      },
    ],
    connections: [
      {
        id: "c",
        from: { node: "odd", port: 0 },
        to: { node: "store", port: 0 },
        part: "Ore",
      },
    ],
  };
  await canvas();
  // Of the unknown machine, and of the container that takes its part.
  expect(screen.getAllByAltText("Output Ore")).toHaveLength(2);
  expect(
    screen.getByAltText("Industrial Storage Container"),
  ).toBeInTheDocument();
});

test("tidies up the canvas as one step, but not in build mode", async () => {
  stored = connect(
    oreAndPlate,
    new Map(recipes.map((r) => [r.name, r])),
    "line",
    { node: "ore", port: 0 },
    { node: "plate", port: 0 },
  );
  await canvas();
  await userEvent.click(screen.getByRole("button", { name: "Tidy up layout" }));
  const [ore, plate] = planNow().nodes;
  expect(plate.x).toBeGreaterThan(ore.x + 96);
  expect(plate.y).toBe(ore.y);
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Undo" }));
  expect(planNow()).toEqual(stored);

  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  await userEvent.click(
    screen.getByRole("menuitem", { name: "Tidy up layout" }),
  );
  expect(planNow().nodes).toEqual([ore, plate]);
  await userEvent.click(screen.getByRole("button", { name: "Build mode" }));
  expect(screen.getByRole("button", { name: "Tidy up layout" })).toBeDisabled();
});

test("shows the world map on the top level only, where nothing is tidied up", async () => {
  const block = {
    type: "outpost",
    title: "Block",
    blueprint: false,
    inputs: 0,
    outputs: 0,
  } as const;
  stored = {
    ...emptyPlan,
    nodes: [
      node("block", block),
      { ...node("ore", { type: "recipe", recipe: "Ore" }), parent: "block" },
    ],
  };
  const pane = await canvas();
  const map = () => document.querySelector('img[src$="World_Map.webp"]');
  const toggle = () => screen.getByRole("button", { name: "World map" });
  const tidy = () => screen.getByRole("button", { name: "Tidy up layout" });
  expect(map()).not.toBeInTheDocument();
  await userEvent.click(toggle());
  expect(map()).toBeInTheDocument();
  expect(calls("settings_save")[0][1]).toMatchObject({
    settings: { worldMap: true },
  });
  expect(tidy()).toBeDisabled();

  const style = () => screen.queryByRole("button", { name: "Realistic map" });
  const credit = () =>
    screen.queryByRole("button", {
      name: "Map rendered by FICSIT Atlas (https://ficsit-atlas.com)",
    });
  expect(credit()).not.toBeInTheDocument();
  const realistic = () =>
    document.querySelector('img[src$="World_Map_Realistic.webp"]');
  await userEvent.click(style()!);
  expect(realistic()).toBeInTheDocument();
  await userEvent.click(credit()!);
  expect(calls("map_maker_open")).toHaveLength(1);
  expect(map()).not.toBeInTheDocument();
  expect(calls("settings_save")[1][1]).toMatchObject({
    settings: { worldMap: true, realisticMap: true },
  });
  await userEvent.click(toggle());
  expect(realistic()).not.toBeInTheDocument();
  expect(style()).not.toBeInTheDocument();
  expect(credit()).not.toBeInTheDocument();
  // As it was left.
  await userEvent.click(toggle());
  expect(realistic()).toBeInTheDocument();
  await userEvent.click(style()!);
  expect(map()).toBeInTheDocument();

  fireEvent.doubleClick(
    pane.closest(".react-flow")!.querySelector('[data-id="block"]')!,
  );
  expect(map()).not.toBeInTheDocument();
  expect(toggle()).toBeDisabled();
  expect(tidy()).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  expect(map()).toBeInTheDocument();
  await userEvent.click(toggle());
  expect(map()).not.toBeInTheDocument();
  expect(tidy()).toBeEnabled();
});

test("keeps the view from afar when the world map goes off", async () => {
  const block = {
    type: "outpost",
    title: "Block",
    blueprint: false,
    inputs: 0,
    outputs: 0,
  } as const;
  stored = { ...emptyPlan, nodes: [node("block", block)] };
  const flow = (await canvas()).closest(".react-flow")!;
  const view = () =>
    document.querySelector<HTMLElement>(".react-flow__viewport")!.style
      .transform;
  const map = screen.getByRole("button", { name: "World map" });
  await userEvent.click(map);
  const pane = flow.querySelector(".react-flow__pane")!;
  for (let i = 0; i < 12; i++) {
    fireEvent.wheel(pane, { deltaY: 400, clientX: 300, clientY: 200 });
  }
  const afar = view();
  expect(afar).toContain("scale(0.03)");

  await userEvent.click(map);
  fireEvent.doubleClick(flow.querySelector('[data-id="block"]')!);
  expect(view()).not.toBe(afar);
  await userEvent.keyboard("{Escape}");
  expect(view()).toBe(afar);
});

test("spreads the canvas again when the layout changes as a whole", async () => {
  const [ore, plate] = oreAndPlate.nodes;
  stored = {
    ...oreAndPlate,
    nodes: [ore, { ...plate, x: 101 }, { ...plate, id: "third", x: 202 }],
  };
  await canvas();
  /** Between the two, on the canvas for each unit of the plan. */
  const spread = () => {
    const [a, b] = ["plate", "third"].map((id) => {
      const { transform } = document.querySelector<HTMLElement>(
        `[data-id="${id}"]`,
      )!.style;
      return transform.match(/-?[\d.]+/g)!.map(Number);
    });
    const [, from, to] = planNow().nodes;
    return (
      Math.hypot(b[0] - a[0], b[1] - a[1]) /
      Math.hypot(to.x - from.x, to.y - from.y)
    );
  };
  const tight = spread();
  expect(tight).toBeGreaterThan(2.2);
  await userEvent.click(screen.getByRole("button", { name: "Tidy up layout" }));
  // Tidied up, there is room for machines of this size.
  expect(spread()).toBeCloseTo(2);
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(planNow()).toEqual(stored);
  expect(spread()).toBeCloseTo(tight);
});

test("spreads the canvas again when one machine moves without a drag", async () => {
  const [ore, plate] = oreAndPlate.nodes;
  stored = {
    ...oreAndPlate,
    nodes: [ore, { ...plate, x: 500 }, { ...plate, id: "third", x: 596 }],
    connections: [],
  };
  await canvas();
  /** Of the canvas: where a machine that stays is, for each unit of the plan. */
  const spread = () =>
    Number(
      document
        .querySelector<HTMLElement>('[data-id="plate"]')!
        .style.transform.match(/-?[\d.]+/)![0],
    );
  const tight = spread();
  const { update, endGroup } = usePlanStore.getState();
  const third = (x: number) => (plan: Plan) => ({
    ...plan,
    nodes: plan.nodes.map((n) => (n.id === "third" ? { ...n, x } : n)),
  });
  // By a drag the canvas stands still.
  act(() => update(third(900), MOVE));
  act(endGroup);
  expect(spread()).toBe(tight);
  await userEvent.keyboard("{Control>}z{/Control}");
  await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
  expect(spread()).toBeLessThan(tight);
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(planNow()).toEqual(stored);
  expect(spread()).toBe(tight);
});

test("ends the drag of a machine that a friend deletes", async () => {
  const [ore, plate] = oreAndPlate.nodes;
  stored = {
    ...oreAndPlate,
    nodes: [
      { ...ore, x: 100 },
      { ...plate, x: 500 },
      { ...plate, id: "third", x: 900 },
    ],
    connections: [],
  };
  await canvas();
  const { update } = usePlanStore.getState();
  const place = () =>
    document.querySelector<HTMLElement>('[data-id="plate"]')!.style.transform;
  const before = place();
  const { nodes } = planNow();
  mouse("mouseDown", screen.getByAltText("Ore"), 0);
  for (const x of [20, 40, 60]) mouse("mouseMove", window, x);
  act(() => update((p) => ({ ...p, nodes: p.nodes.slice(1) })));
  mouse("mouseUp", window, 60);
  expect(document.querySelector("[data-busy]")).toBeNull();
  // Back again, with the others against each other: the canvas has to spread.
  const [, second, third] = nodes;
  act(() =>
    update((p) => ({
      ...p,
      nodes: [nodes[0], { ...second, y: 40 }, { ...third, x: 596 }],
    })),
  );
  expect(place()).not.toBe(before);
});

test("leaves the rest of a selection where it is when a friend deletes the dragged one", async () => {
  const [ore, plate] = oreAndPlate.nodes;
  stored = {
    ...oreAndPlate,
    nodes: [
      { ...ore, x: 103, y: 7 },
      { ...plate, x: 511, y: 13 },
      { ...plate, id: "third", x: 917, y: 29 },
    ],
    connections: [],
  };
  await canvas();
  const grid = { on: true, x: 10, y: 10 };
  act(() => useSettingsStore.getState().change({ machineGrid: grid }));
  await userEvent.keyboard("{Control>}a{/Control}");
  mouse("mouseDown", screen.getByAltText("Ore"), 0);
  for (const x of [20, 40, 63]) mouse("mouseMove", window, x);
  const dragged = planNow().nodes.slice(1);
  expect(dragged[0].x).toBeGreaterThan(511);
  const { update } = usePlanStore.getState();
  act(() => update((p) => ({ ...p, nodes: p.nodes.slice(1) })));
  const steps = usePlanStore.getState().past.length;
  mouse("mouseMove", window, 87);
  // A browser sends both, in this order.
  fireEvent.pointerUp(window);
  mouse("mouseUp", window, 87);
  expect(planNow().nodes).toEqual(dragged);
  expect(usePlanStore.getState().past).toHaveLength(steps);

  // The arrow keys work again.
  await act(() => new Promise((done) => setTimeout(done)));
  const element = document.querySelector<HTMLElement>('[data-id="plate"]')!;
  fireEvent.keyDown(element, { key: "ArrowRight" });
  expect(planNow().nodes[0].x).toBeGreaterThan(dragged[0].x);
  expect(usePlanStore.getState().past).toHaveLength(steps + 1);
});

test("puts a design in the middle of the screen on a canvas that is spread", async () => {
  const [, plate] = oreAndPlate.nodes;
  stored = {
    ...oreAndPlate,
    nodes: [plate, { ...plate, id: "beside", x: 101 }],
  };
  await canvas();
  const post = node("post", specialKind("outpost"));
  await act(async () =>
    useOptimiserStore.setState({
      placing: {
        text: planText({ ...emptyPlan, nodes: [post] }),
        flows: {},
      },
    }),
  );
  const { nodes } = planNow();
  expect(nodes.slice(0, 2)).toEqual(stored.nodes);
  expect(nodes[2]).toMatchObject({ x: 0, y: 300 });
  const numbers = (selector: string) =>
    document
      .querySelector<HTMLElement>(selector)!
      .style.transform.match(/-?[\d.]+/g)!
      .map(Number);
  const [x, y] = numbers(".react-flow__viewport");
  const left = (id: string) => numbers(`[data-id="${id}"]`)[0];
  /** What a unit of the plan is on the canvas. */
  const by = (left("beside") - left("plate")) / 101;
  expect(by).toBeGreaterThan(2.2);
  // Where the middle of an outpost is, on a screen of 500 by 500.
  expect(55 * by + x).toBeCloseTo(250);
  expect((300 + 75) * by + y).toBeCloseTo(250);
});

test("tidies up a design as it is put down, and nothing else", async () => {
  stored = oreAndPlate;
  await canvas();
  await userEvent.click(screen.getByRole("button", { name: "World map" }));
  const before = planNow();
  const outpost = { ...node("post", specialKind("outpost")), x: 5, y: 5 };
  const inside = oreAndPlate.nodes.map((n) => ({ ...n, parent: "post" }));
  const design = connect(
    { ...emptyPlan, nodes: [outpost, ...inside] },
    new Map(recipes.map((r) => [r.name, r])),
    "line",
    { node: "ore", port: 0 },
    { node: "plate", port: 0 },
  );
  await act(async () =>
    useOptimiserStore.setState({
      placing: { text: planText(design), flows: { line: "10", other: null } },
    }),
  );
  const placed = planNow();
  const [first, second, post, ore, plate] = placed.nodes;
  expect([first, second]).toEqual(before.nodes);
  expect(post).toMatchObject({ parent: null, x: 0, y: 300 });
  expect(plate.x).toBeGreaterThan(ore.x + 96);
  expect(plate.y).toBe(ore.y);
  expect(usePlanStore.getState().past).toEqual([before]);

  // There is nothing left to tidy up inside.
  fireEvent.doubleClick(
    document.querySelector(`.react-flow__node[data-id="${post.id}"]`)!,
  );
  await userEvent.click(screen.getByRole("button", { name: "Tidy up layout" }));
  expect(planNow()).toBe(placed);
});

test("works by keyboard and disables what cannot act", async () => {
  await canvas();
  const button = screen.getByRole("button", { name: "Menu" });
  act(() => button.focus());
  await userEvent.keyboard("{Enter}");
  for (const name of ["Undo", "Redo", "Cut", "Copy", "Select all", "Save"]) {
    expect(screen.getByRole("menuitem", { name })).toBeDisabled();
  }
  const item = (name: string) => screen.getByRole("menuitem", { name });
  expect(item("Paste")).toHaveFocus();
  await userEvent.keyboard("{ArrowDown}");
  expect(item("Export…")).toHaveFocus();
  await userEvent.keyboard("{End}{ArrowDown}");
  expect(item("Paste")).toHaveFocus();
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(button).toHaveFocus();
});

test("hands a picture of the canvas to the backend to save", async () => {
  stored = oreAndPlate;
  await canvas();
  await menu("Export picture…");
  await vi.waitFor(() => expect(calls("picture_export")).toHaveLength(1));
  const [, png] = calls("picture_export")[0];
  expect(new TextDecoder().decode(png as Uint8Array)).toBe("PNG");
});

test("makes one picture at a time", async () => {
  stored = oreAndPlate;
  let saved = () => {};
  invoke.mockImplementation((command: string, args) =>
    command === "picture_export"
      ? new Promise<void>((resolve) => (saved = resolve))
      : backend(command, args as { plan: Plan; code: string }),
  );
  await canvas();
  const draw = vi.fn(async () => new Blob());
  await menu("Export picture…");
  await vi.waitFor(() => expect(calls("picture_export")).toHaveLength(1));
  await act(() => useFileStore.getState().exportPicture(draw));
  expect(draw).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  const item = screen.getByRole("menuitem", { name: "Export picture…" });
  expect(item).toBeDisabled();
  await act(async () => saved());
  expect(item).toBeEnabled();
});

test("has no picture to export of an empty canvas", async () => {
  await canvas();
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  expect(
    screen.getByRole("menuitem", { name: "Export picture…" }),
  ).toBeDisabled();
});

test("changes settings at once, for the canvas and the backend", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stored = oreAndPlate;
  numbers = { ...noNumbers, values: { ore: "-2/3" } };
  await canvas();
  await menu("Settings");
  expect(screen.getByRole("dialog", { name: "Settings" })).toBeVisible();

  const digits = screen.getByLabelText("Number on a machine: Decimals");
  await userEvent.clear(digits);
  await userEvent.type(digits, "3");
  await userEvent.tab();
  expect(screen.getByText("-0.667")).toHaveAttribute("title", "-2/3");

  // Out of range: not taken over.
  const backups = screen.getByLabelText("Backups to keep");
  await userEvent.clear(backups);
  await userEvent.type(backups, "0{Tab}");
  expect(backups).toHaveValue(10);

  // The sliders: shown while they move, saved once they are let go.
  for (const [label, name, property, from] of [
    ["Icon size", "iconSize", "--icon-size", 1],
    ["Factory size", "factorySize", "--factory-size", 1.2],
    ["Waypoint size", "waypointSize", "--waypoint-size", 1.2],
  ] as const) {
    const slider = screen.getByLabelText<HTMLInputElement>(label);
    const size = () =>
      Number(document.documentElement.style.getPropertyValue(property));
    expect(size()).toBe(from);
    const saves = calls("settings_save").length;
    fireEvent.input(slider, { target: { value: "150" } });
    expect(size()).toBeCloseTo(from * 1.5);
    expect(calls("settings_save")).toHaveLength(saves);
    fireEvent.change(slider);
    expect(calls("settings_save").slice(-1)[0][1]).toMatchObject({
      settings: { [name]: 150 },
    });
    const reset = { name: "Reset to 100%" };
    await userEvent.click(
      within(slider.parentElement!).getByRole("button", reset),
    );
    expect(size()).toBe(from);
    expect(slider).toHaveValue("100");
  }

  await userEvent.click(screen.getByLabelText("Autosave"));
  await userEvent.selectOptions(screen.getByLabelText("Theme"), "light");
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(calls("settings_save").slice(-1)[0][1]).toMatchObject({
    settings: {
      autosave: false,
      backups: 10,
      iconSize: 100,
      factorySize: 100,
      waypointSize: 100,
      theme: "light",
      numbers: { machine: { decimals: 3 } },
    },
  });

  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  act(() => usePlanStore.getState().update(() => emptyPlan));
  await act(() => vi.advanceTimersByTimeAsync(60 * 60 * 1000));
  expect(calls("plan_save")).toEqual([]);
  vi.useRealTimers();
});

test("takes the game data from the own game, and back", async () => {
  stored = oreAndPlate;
  await canvas();
  await menu("Settings");
  const button = (name: RegExp) => screen.getByRole("button", { name });
  const section = within(screen.getByRole("region", { name: "Game data" }));
  const back = button(/^Back to built-in/);
  expect(section.getByRole("status")).toHaveTextContent("built into the app");
  expect(back).toBeDisabled();

  // A file that is no good changes nothing.
  loading = () => Promise.reject({ kind: "docs", message: "no classes" });
  await userEvent.click(button(/^Load from your game/));
  expect(section.getByRole("alert")).toHaveTextContent(
    "This is not the file en-US.json of the game, or this version of the app cannot read it. Nothing has changed. (no classes)",
  );
  expect(section.getByRole("status")).toHaveTextContent("built into the app");
  expect(calls("plan_calculate")).toHaveLength(1);

  // As does calling it off.
  loading = () => Promise.resolve(null);
  await userEvent.click(button(/^Load from your game/));
  expect(section.queryByRole("alert")).not.toBeInTheDocument();
  expect(back).toBeDisabled();

  // Without the recipe of a machine in the factory, which stays.
  loading = async () => {
    gameData = { source: "own", loadedAt: Date.UTC(2027, 5, 15) };
    return recipeList([recipes[0]]);
  };
  await userEvent.click(button(/^Load from your game/));
  expect(section.getByRole("status")).toHaveTextContent(/loaded on .*2027/);
  expect(calls("plan_calculate")).toHaveLength(2);
  expect(planNow()).toBe(useFileStore.getState().saved);
  expect(screen.getByAltText("Iron Plate")).toBeInTheDocument();

  await userEvent.click(back);
  expect(section.getByRole("status")).toHaveTextContent("built into the app");
  expect(calls("plan_calculate")).toHaveLength(3);

  // One at a time, and no friend joins on numbers that are about to go.
  let done = (_: null) => {};
  loading = () => new Promise((resolve) => (done = resolve));
  await userEvent.click(button(/^Load from your game/));
  expect(button(/^Load from your game/)).toBeDisabled();
  for (const share of [
    () => useShareStore.getState().start(),
    () => useShareStore.getState().join("code"),
  ]) {
    await act(share);
    expect(useShareStore.getState()).toMatchObject({
      status: "off",
      reason: "loading",
    });
  }
  expect([...calls("share_start"), ...calls("share_join")]).toEqual([]);
  await act(async () => done(null));
  expect(button(/^Load from your game/)).toBeEnabled();

  // The friend would keep the old numbers.
  act(() => useShareStore.setState({ status: "waiting" }));
  expect(button(/^Load from your game/)).toBeDisabled();
});

test("connects an imported machine to its ports once the game data have it", async () => {
  const line = (id: string, port: number, part: string) => ({
    id,
    from: { node: "box", port: 0 },
    to: { node: "new", port },
    part,
  });
  stored = {
    ...emptyPlan,
    nodes: [
      node("box", specialKind("splurger")),
      node("new", { type: "recipe", recipe: "New" }),
    ],
    connections: [line("a", 0, "Ore"), line("b", 1, "Slag")],
  };
  await canvas();
  act(() => usePlanStore.getState().update((p) => ({ ...p, multipliers: {} })));
  loading = async () =>
    recipeList([...recipes, recipe("New", ["Slag", "Ore"], ["Plate"])]);
  await menu("Settings");
  await userEvent.click(
    screen.getByRole("button", { name: /^Load from your game/ }),
  );
  const ports = () => planNow().connections.map((c) => c.to.port);
  expect(ports()).toEqual([1, 0]);
  expect(usePlanStore.getState().past).toHaveLength(1);
  act(() => usePlanStore.getState().undo());
  expect(planNow().multipliers).toBeUndefined();
  expect(ports()).toEqual([1, 0]);
});

test("says so when the own game data cannot be read any more", async () => {
  gameData = { source: "broken" };
  await canvas();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "could not be read, so the app uses its built-in data",
  );
});

test("shows the any part icon for a picture that is not there", async () => {
  stored = oreAndPlate;
  await canvas();
  const icon = screen.getByAltText("Ore");
  fireEvent.error(icon);
  expect(icon.getAttribute("src")).toMatch(/anypart|^data:image/);
  expect(screen.getByAltText("Iron Plate")).toHaveAttribute(
    "src",
    "asset:///icons/Press.png",
  );
});

test("speaks Dutch, and searches in both languages", async () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["nl-BE"]);
  fireEvent.doubleClick(await canvas());
  expect(document.documentElement).toHaveAttribute("lang", "nl");
  expect(calls("language_use").pop()).toEqual(["language_use", { code: "nl" }]);
  expect(
    screen.getByRole("dialog", { name: "Machine toevoegen" }),
  ).toBeVisible();

  for (const query of ["buiten", "outp"]) {
    await userEvent.clear(screen.getByRole("searchbox"));
    await userEvent.type(screen.getByRole("searchbox"), query);
    expect(screen.getByRole("button", { name: /^Buitenpost/ })).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Thin Plate" }),
    ).not.toBeInTheDocument();
  }
  await userEvent.clear(screen.getByRole("searchbox"));
  await userEvent.click(screen.getByRole("button", { name: "Iron Plate" }));
  // The plan keeps the English name.
  expect(planNow().nodes[0].kind).toEqual({
    type: "recipe",
    recipe: "Iron Plate",
  });
});

test("tells of a newer version on start, and opens its page", async () => {
  checkUpdates = true;
  release = "v0.2.0";
  await canvas();
  const notice = await screen.findByText(
    "Version 0.2.0 is out. You have 0.1.0.",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Open the download page" }),
  );
  expect(calls("release_open")).toHaveLength(1);
  expect(notice).not.toBeInTheDocument();
});

test("checks for updates quietly, and not at all when that is off", async () => {
  await canvas();
  expect(github).not.toHaveBeenCalled();
  act(() => useSettingsStore.getState().change({ checkUpdates: true }));
  await vi.waitFor(() => expect(github).toHaveBeenCalledTimes(1));
  await act(async () => {});
  expect(useFileStore.getState().notice).toBeNull();

  await menu("Check for updates");
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Could not check for updates: offline",
  );
  release = "v0.1.0";
  await menu("Check for updates");
  expect(
    await screen.findByText("There is no newer version. You have 0.1.0."),
  ).toBeVisible();
});

test("tells in the menu whose game it is", async () => {
  await canvas();
  await menu("About");
  const about = screen.getByRole("dialog", { name: "About" });
  expect(about).toHaveTextContent(/unofficial.*Coffee Stain/);
  await userEvent.click(within(about).getByRole("button", { name: "Close" }));
  expect(about).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Menu" })).toHaveFocus();
});

test("opens outposts, goes back up and stays on a level that exists", async () => {
  stored = {
    ...oreAndPlate,
    nodes: [
      ...oreAndPlate.nodes,
      node("a", specialKind("outpost")),
      {
        ...node("b", {
          ...specialKind("blueprint"),
          title: "Mall",
        } as NodeKind),
        parent: "a",
      },
    ],
  };
  await canvas();
  const path = () =>
    screen.queryByRole("navigation", { name: "Path" })?.textContent;
  expect(path()).toBeUndefined();
  expect(screen.queryByAltText("Mall")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Limit: Outpost")).not.toBeInTheDocument();

  fireEvent.doubleClick(screen.getByAltText("Outpost"));
  expect(path()).toBe("FactoryOutpost");
  expect(screen.queryByAltText("Ore")).not.toBeInTheDocument();
  expect(screen.getByLabelText("Limit: Mall")).toBeInTheDocument();
  fireEvent.doubleClick(screen.getByAltText("Mall"));
  expect(path()).toBe("FactoryOutpostMall");
  fireEvent.click(screen.getByLabelText("Add input"));
  expect(screen.getByAltText("Input Any part")).toBeInTheDocument();

  // Escape is for what is open first.
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  await userEvent.keyboard("{Escape}");
  expect(path()).toBe("FactoryOutpostMall");
  await userEvent.keyboard("{Escape}");
  expect(path()).toBe("FactoryOutpost");

  await userEvent.keyboard("{Control>}a{/Control}");
  expect(document.querySelectorAll(".react-flow__node.selected")).toHaveLength(
    1,
  );
  fireEvent.doubleClick(screen.getByAltText("Mall"));
  act(() =>
    usePlanStore
      .getState()
      .update((p) => removeNodes(p, new Map(), new Set(["a"]))),
  );
  expect(path()).toBeUndefined();
  expect(planNow().nodes).toHaveLength(2);
});

test("renames an outpost and turns it into a blueprint", async () => {
  stored = { ...emptyPlan, nodes: [node("a", specialKind("outpost"))] };
  await canvas();
  const choose = async (item: string) => {
    rightClick(document.querySelector("[data-id=a] img")!);
    await userEvent.click(screen.getByRole("menuitem", { name: item }));
  };
  await choose("Rename");
  expect(screen.getByLabelText("Title")).toHaveFocus();
  await userEvent.keyboard("Iron{Enter}");
  expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
  expect(screen.getByText("Iron")).toBeInTheDocument();
  await choose("Turn into blueprint");
  expect(screen.getByLabelText("Limit: Iron")).toBeInTheDocument();
  expect(planNow().nodes[0].kind).toMatchObject({
    title: "Iron",
    blueprint: true,
  });
  await userEvent.keyboard("{Control>}zz{/Control}");
  expect(planNow()).toEqual(stored);
});

test("shows why a number is missing, and none in solver mode None", async () => {
  stored = oreAndPlate;
  numbers = {
    ...noNumbers,
    values: { ore: null, plate: null },
    issues: [{ kind: "unsolved", nodes: ["ore"], connections: [] }],
  };
  await canvas();
  expect(screen.getAllByText("?").map((n) => n.title)).toEqual([
    expect.stringMatching(/^The calculation found no numbers/),
    "unknown",
  ]);
  act(() => useSettingsStore.getState().change({ solver: "none" }));
  expect(screen.queryByText("?")).not.toBeInTheDocument();
  expect(calls("plan_calculate")).toHaveLength(1);
  act(() => useSettingsStore.getState().change({ solver: "basic" }));
  await act(async () => {});
  expect(calls("plan_calculate")[1][1]).toMatchObject({ mode: "basic" });
  expect(screen.getAllByText("?")).toHaveLength(2);
});

test("says what is wrong on the machine and in a list that leads there", async () => {
  stored = {
    ...emptyPlan,
    nodes: [
      node("ore", { type: "recipe", recipe: "Ore" }),
      node("out", specialKind("outpost")),
      {
        ...node("plate", { type: "recipe", recipe: "Iron Plate" }),
        parent: "out",
        limit: "x",
      },
    ],
  };
  numbers = {
    ...noNumbers,
    values: { ore: "1", plate: null },
    issues: [
      {
        kind: "held",
        nodes: ["ore"],
        connections: [],
        port: { output: true, port: 0 },
      },
      { kind: "unlimited", nodes: ["plate", "gone"], connections: ["gone"] },
      { kind: "unlimited", nodes: ["gone"], connections: [] },
    ],
  };
  await canvas();
  // Good to know, but no problem to count.
  const held = screen.getByLabelText(/^Limit not reached/);
  expect(held.ariaLabel).toMatch(/takes no more Ore/);
  act(() => held.focus());
  expect(screen.getByRole("tooltip")).toHaveTextContent(/takes no more Ore/);
  await userEvent.keyboard("{Escape}");
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  expect(screen.getByLabelText(/^Problems inside: 2/)).toHaveTextContent("2");

  const button = screen.getByRole("button", { name: "Problems: 2" });
  await userEvent.click(button);
  const list = screen.getByRole("complementary", { name: "Problems" });
  expect(
    within(list)
      .getAllByRole("button", { expanded: true })
      .map((b) => b.textContent),
  ).toEqual(["Not a valid limit1", "No limit1", "Limit not reached1"]);
  await userEvent.click(within(list).getByText(/Enter a limit/));
  expect(document.querySelector("nav")).toHaveTextContent("FactoryOutpost");
  expect(
    screen.getByLabelText(/^Not a valid limit\. “x”.*No limit/),
  ).toBeInTheDocument();

  // Not while building.
  await userEvent.click(screen.getByRole("button", { name: "Build mode" }));
  expect(screen.queryByText(/^Problems/)).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/^Not a valid limit/)).not.toBeInTheDocument();
});

test("shows connections that no longer fit a recipe", async () => {
  const line = (id: string, port: number) => ({
    id,
    from: { node: "odd", port: 0 },
    to: { node: "plate", port },
    part: "Slag",
  });
  stored = {
    ...oreAndPlate,
    nodes: [
      ...oreAndPlate.nodes,
      node("odd", { type: "recipe", recipe: "Slag maker" }),
    ],
    connections: [line("other", 0), line("gone", 1)],
  };
  const issue = (id: string, port: number): Issue => ({
    kind: "wrongPart",
    nodes: ["plate"],
    connections: [id],
    port: { output: false, port },
  });
  numbers = {
    ...noNumbers,
    ports: { "plate:in:0": "50/3" },
    issues: [issue("other", 0), issue("gone", 1)],
  };
  await canvas();
  // What the machine still needs, and the port without which no line shows.
  expect(screen.getByText("16.67")).toBeInTheDocument();
  expect(screen.getByLabelText("Input Slag")).toBeInTheDocument();
  expect(screen.getByLabelText("Input Ore")).toBeInTheDocument();
  expect(screen.getByLabelText(/^Connection does not fit/).ariaLabel).toMatch(
    /carries Slag, but “Iron Plate” has Ore at that port.*carries Slag, but “Iron Plate” has no such port/,
  );

  // The port that the recipe has is open, the one that is gone is not.
  const told = async (handle: string) => {
    const at = `[data-nodeid=plate][data-handleid="${handle}"]`;
    await userEvent.click(document.querySelector(at)!);
    return screen.getByRole("dialog").textContent;
  };
  expect(await told("in:0")).toMatch(/^OreTakes in16.67\/min.*Not connected/);
  expect(await told("in:1")).not.toMatch(/Not connected/);
  fireEvent.pointerDown(document.querySelector(".react-flow__pane")!);

  await userEvent.click(screen.getByRole("button", { name: "Problems: 2" }));
  act(() => usePlanStore.getState().update((p) => ({ ...p, connections: [] })));
  expect(screen.queryByLabelText("Input Slag")).not.toBeInTheDocument();
});

test("says why there are no numbers at all", async () => {
  stored = oreAndPlate;
  invoke.mockImplementation((command, args) =>
    command === "plan_calculate"
      ? Promise.reject({ kind: "internal", message: "out of paper" })
      : backend(command, args),
  );
  await canvas();
  expect(screen.getByText(/failed.*out of paper/)).toBeVisible();
  expect(screen.getAllByText("?")[0].title).toMatch(/out of paper/);
  expect(screen.getByRole("button", { name: "Problems: 1" })).toBeVisible();
});

test("offers to stop a calculation that takes long", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  stored = oreAndPlate;
  numbers = { ...noNumbers, values: { ore: "7", plate: "8" } };
  await canvas();
  invoke.mockImplementation((command, args) =>
    command === "plan_calculate"
      ? new Promise(() => {})
      : backend(command, args),
  );
  await userEvent.type(screen.getByLabelText("Limit: Ore"), "1");
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(screen.queryByText("Calculating…")).not.toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(screen.getByText("Calculating…")).toBeVisible();
  expect(screen.getByText("7")).toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "Stop" }));
  expect(screen.queryByText("Calculating…")).not.toBeInTheDocument();
  expect(calls("plan_calculate_stop")).toHaveLength(1);
  expect(screen.queryByText("7")).not.toBeInTheDocument();
  // Two machines and their two free ports.
  expect(screen.getAllByText("?").length).toBeGreaterThanOrEqual(4);
  vi.useRealTimers();
});

test("shows no totals of all copies inside a blueprint", async () => {
  stored = {
    ...emptyPlan,
    nodes: [
      node("b", { ...specialKind("blueprint"), inputs: 1 } as NodeKind),
      node("o", { ...specialKind("outpost"), inputs: 1 } as NodeKind),
    ],
  };
  numbers = { ...noNumbers, ports: { "b:in:0": "90", "o:in:0": "80" } };
  await canvas();
  expect(screen.getByText("90")).toBeInTheDocument();
  fireEvent.doubleClick(screen.getByAltText("Blueprint"));
  expect(screen.getByAltText("Input Any part")).toBeInTheDocument();
  expect(screen.queryByText("90")).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  fireEvent.doubleClick(screen.getByAltText("Outpost"));
  expect(screen.getByText("80")).toBeInTheDocument();
});

test("sets up machines in the panel of their menu, a field as one step", async () => {
  stored = oreAndPlate;
  numbers = {
    ...noNumbers,
    values: { ore: "3", plate: "16/3" },
  };
  await canvas();
  await userEvent.keyboard("{Control>}a{/Control}");
  rightClick(screen.getByLabelText("Limit: Iron Plate").closest("div")!);
  const panel = screen.getByRole("dialog", { name: "Iron Plate" });
  const field = (name: string) => within(panel).getByLabelText(name);
  const nodes = () => usePlanStore.getState().plan.nodes;

  await userEvent.type(field("Title"), "North");
  await userEvent.clear(field("Clock speed %"));
  await userEvent.type(field("Clock speed %"), "150");
  expect(nodes().map((n) => [n.title, n.clock])).toEqual([
    ["North", "150"],
    ["North", "150"],
  ]);
  // Out of range: marked, and not taken over.
  await userEvent.type(field("Clock speed %"), "0");
  expect(field("Clock speed %")).toHaveAttribute("aria-invalid", "true");
  expect(nodes()[0].clock).toBe("150");
  await userEvent.tab();
  expect(field("Clock speed %")).toHaveValue("150");
  expect(usePlanStore.getState().past).toHaveLength(2);

  // Each to the next whole number of its own.
  await userEvent.click(
    within(panel).getByRole("button", { name: "Lower the clock speed" }),
  );
  expect(nodes().map((n) => n.clock)).toEqual(["225/2", "400/3"]);

  await userEvent.click(field("Whole machines"));
  // A slot fills those before it; the last one that is in comes out again.
  await userEvent.click(field("Somersloop 2"));
  expect(field("Somersloop 1")).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(field("Somersloop 2"));
  expect(nodes()[1].shards).toBe(1);
  await userEvent.click(field("Somersloop 2"));
  expect(nodes()[1]).toMatchObject({ autoRound: true, shards: 2 });
  expect(nodes()[1]).not.toHaveProperty("clock");
  expect(screen.getAllByTitle("Somersloop")).toHaveLength(2);
  expect(screen.getByLabelText("Limit: Iron Plate")).toHaveAttribute(
    "data-auto",
  );

  await userEvent.click(field("Parts per minute"));
  expect(nodes().every((n) => n.ppm)).toBe(true);
  expect(field("Most per minute")).toHaveValue("");
  await userEvent.click(field("Machines"));

  // Typing turns auto round off and goes on in the same field.
  await userEvent.clear(field("Clock speed %"));
  await userEvent.type(field("Clock speed %"), "80");
  expect(field("Clock speed %")).toHaveFocus();
  expect(nodes().map((n) => [n.clock, n.autoRound])).toEqual([
    ["80", undefined],
    ["80", undefined],
  ]);
});

test("tells how much goes through a port, by click and by key", async () => {
  const link = (id: string, to: string) => ({
    id,
    from: { node: "ore", port: 0 },
    to: { node: to, port: 0 },
    part: "Ore",
  });
  stored = {
    ...oreAndPlate,
    nodes: [
      ...oreAndPlate.nodes,
      node("other", { type: "recipe", recipe: "Thin Plate" }),
      node("box", { type: "storage", mode: "full" }),
    ],
    connections: [link("a", "plate"), link("b", "other")],
  };
  numbers = {
    ...noNumbers,
    flows: { a: "10/3", b: "1" },
    ports: {
      "ore:out:0": "13/3",
      "plate:in:0": null,
      "other:in:0": "1",
      "plate:out:0": "5/2",
    },
  };
  await canvas();
  const at = (id: string, handle: string) =>
    document.querySelector<HTMLElement>(
      `[data-nodeid=${id}][data-handleid="${handle}"]`,
    )!;
  const told = () => screen.queryByRole("dialog")?.textContent;

  await userEvent.click(at("ore", "out:0"));
  expect(told()).toBe("OreOutputs4.33/min= 13/3 /min");
  await userEvent.click(at("ore", "out:0"));
  expect(told()).toBeUndefined();

  // Exact as it is, and nothing takes it.
  await userEvent.click(at("plate", "out:0"));
  expect(told()).toMatch(
    /^PlateOutputs2.5\/minNot connectedThe numbers assume that this is taken away/,
  );
  // Another port takes its place.
  await userEvent.click(at("plate", "in:0"));
  expect(told()).toBe("OreTakes in?unknown");
  await userEvent.click(at("box", "in:0"));
  expect(told()).toBe("Any partNot connected");
  fireEvent.pointerDown(document.querySelector(".react-flow__pane")!);
  expect(told()).toBeUndefined();

  at("other", "in:0").focus();
  await userEvent.keyboard("{Enter}");
  expect(told()).toBe("OreTakes in1/min");
  await userEvent.keyboard("{Escape}");
  expect(told()).toBeUndefined();
  expect(at("other", "in:0")).toHaveFocus();
});

test("adds up the ports of an outpost with the same part", async () => {
  const out = { ...specialKind("outpost"), inputs: 3 } as NodeKind;
  const link = (port: number) => ({
    id: `${port}`,
    from: { node: "ore", port: 0 },
    to: { node: "a", port },
    part: "Ore",
  });
  stored = {
    ...oreAndPlate,
    nodes: [...oreAndPlate.nodes, node("a", out)],
    connections: [link(0), link(2)],
  };
  numbers = {
    ...noNumbers,
    ports: { "a:in:0": "10", "a:in:1": "0", "a:in:2": "10/3" },
  };
  await canvas();
  const click = (handle: string) =>
    userEvent.click(
      document.querySelector(`[data-nodeid=a][data-handleid="${handle}"]`)!,
    );
  const told = () => screen.getByRole("dialog").textContent;
  await click("in:0");
  expect(told()).toBe("OreTakes in10/minOutpost total13.33/min= 40/3 /min");
  await click("in:1");
  expect(told()).toBe("Any partTakes in0/minNot connected");
  act(() =>
    usePlanStore.setState({
      result: { ...numbers, ports: { ...numbers.ports, "a:in:0": null } },
    }),
  );
  await click("in:2");
  expect(told()).toBe("OreTakes in3.33/min= 10/3 /minOutpost total?");
});

test("starts new machines with the defaults, and applies them to placed ones", async () => {
  stored = oreAndPlate;
  await canvas();
  act(() => useSettingsStore.getState().show(true));
  const settings = screen.getByRole("dialog", { name: "Settings" });
  const other = within(settings).getByRole("group", { name: "Other machines" });

  await userEvent.type(within(other).getByLabelText("Initial limit"), "4");
  await userEvent.click(within(other).getByLabelText("Whole machines"));
  expect(useSettingsStore.getState().settings.machines[""]).toEqual({
    limit: "4",
    autoRound: true,
  });
  expect(planNow().nodes.map((n) => n.limit)).toEqual(["", ""]);
  await userEvent.click(
    within(other).getByRole("button", {
      name: "Apply: Other machines, Initial limit",
    }),
  );
  expect(planNow().nodes.map((n) => n.limit)).toEqual(["4", "4"]);
  expect(usePlanStore.getState().past).toHaveLength(1);

  await userEvent.type(
    within(settings).getByLabelText("Cost of recipes (×)"),
    "{Backspace}2",
  );
  expect(planNow().multipliers).toEqual({ input: "2" });

  await userEvent.click(
    within(settings).getByRole("button", { name: "Close" }),
  );
  fireEvent.doubleClick(document.querySelector(".react-flow__pane")!);
  await userEvent.keyboard("thin{Tab}{Enter}");
  expect(planNow().nodes[2]).toMatchObject({ limit: "4", autoRound: true });
});

test("marks a limit that is reached, and in manual mode a value that differs", async () => {
  stored = {
    ...oreAndPlate,
    nodes: oreAndPlate.nodes.map((n) => ({ ...n, limit: "2" })),
  };
  numbers = { ...noNumbers, values: { ore: "2", plate: "3/2" } };
  const summed = { clock: "100", power: null, inputPoints: "0", cost: [] };
  const plate = { ...summed, count: "3/2", outputPoints: "0" };
  invoke.mockImplementation(async (command: string, args?: never) =>
    command === "plan_summary"
      ? { nodes: { plate }, parts: [] }
      : backend(command, args),
  );
  await canvas();
  const limit = (name: string) => screen.getByLabelText(`Limit: ${name}`);
  expect(limit("Ore")).toHaveAttribute("data-reached");
  expect(limit("Iron Plate")).not.toHaveAttribute("data-reached");
  const value = screen.getByText("1.5").parentElement;
  expect(value).not.toHaveAttribute("data-mismatch");
  const issues: Issue[] = [
    { kind: "conflict", nodes: ["plate"], connections: [] },
  ];
  numbers = { ...numbers, issues };
  act(() => useSettingsStore.getState().change({ solver: "manual" }));
  await act(async () => {});
  expect(screen.getByText("1.5").title).toMatch(/You entered 2,/);
  expect(screen.getByText("1.5").parentElement).toHaveAttribute(
    "data-mismatch",
  );

  // Also when building after it, where the limit itself does not show.
  act(() => usePlanStore.setState({ building: true }));
  const count = await screen.findByText("2×");
  expect(count).toHaveAttribute("data-mismatch");
  expect(count).toHaveAttribute(
    "title",
    expect.stringMatching(/You entered 2,/),
  );
  expect(screen.getByText("≠ 2")).toBeInTheDocument();
});

test("adds up what the panel asks for, and remembers the panel", async () => {
  stored = oreAndPlate;
  await canvas();
  await userEvent.click(screen.getByRole("button", { name: "Summary panel" }));
  await userEvent.selectOptions(screen.getByLabelText("Scope"), "selected");
  expect(calls("plan_summary").slice(-1)[0][1]).toMatchObject({
    selection: { scope: "selected", level: null, selected: [] },
  });
  expect(calls("settings_save").slice(-1)[0][1]).toMatchObject({
    settings: { summary: { open: true, scope: "selected" } },
  });
  await userEvent.click(screen.getByRole("button", { name: "Close: Summary" }));
  expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
});

test("shows what stays in a storage, and leaves its open port alone", async () => {
  const storage = (id: string) =>
    node(id, { type: "storage", mode: "partiallyFull" });
  stored = { ...emptyPlan, nodes: [storage("a"), storage("b"), storage("c")] };
  numbers = {
    ...noNumbers,
    values: { a: "0", b: "60", c: "0" },
    stored: { a: "60", b: "-90", c: "0" },
  };
  await canvas();
  // As a connected one: neither missing nor left over.
  const looks = () =>
    screen.getAllByAltText("Output Any part")[0].parentElement!.className;
  const calculated = looks();
  act(() => usePlanStore.setState({ result: null }));
  expect(looks()).not.toBe(calculated);
  act(() => usePlanStore.setState({ result: numbers }));
  expect(looks()).toBe(calculated);
  expect(screen.getByText("+60")).toHaveAttribute(
    "title",
    "+60 per minute kept in storage",
  );
  expect(screen.getByText("-90")).toHaveAttribute("data-sign", "-");
  expect(screen.queryByText("+0")).not.toBeInTheDocument();
});

test("checks off what is built in build mode, and edits nothing", async () => {
  const ore = node("ore", { type: "recipe", recipe: "Ore" });
  stored = {
    ...emptyPlan,
    nodes: [
      { ...ore, limit: "3" },
      node("out", { ...specialKind("outpost"), inputs: 1 } as NodeKind),
      {
        ...node("plate", { type: "recipe", recipe: "Iron Plate" }),
        parent: "out",
      },
    ],
    connections: [
      {
        id: "a",
        from: { node: "ore", port: 0 },
        to: { node: "out", port: 0 },
        part: "Ore",
      },
    ],
  };
  const pane = await canvas();
  const element = (id: string) =>
    document.querySelector<HTMLElement>(`.react-flow__node[data-id=${id}]`)!;
  // `userEvent` presses without a window, which React Flow needs.
  const click = (id: string, name: string, times = 1) => {
    const target = within(element(id)).getByAltText(name);
    for (let detail = 1; detail <= times; detail++) {
      fireEvent.pointerDown(target);
      fireEvent.click(target, { detail });
    }
    if (times === 2) fireEvent.doubleClick(target);
  };
  const built = () =>
    [...planNow().nodes, ...planNow().connections]
      .filter((x) => x.built)
      .map((x) => x.id);
  click("ore", "Ore");
  await userEvent.click(screen.getByRole("button", { name: "Build mode" }));
  expect(document.querySelector(".react-flow__node.selected")).toBeNull();
  const panel = screen.getByRole("complementary", { name: "Build mode" });
  expect(panel).toHaveTextContent("Machines0 / 2");
  expect(panel).toHaveTextContent("Lines0 / 1");

  click("ore", "Ore");
  expect(built()).toEqual(["ore"]);
  expect(element("ore")).toHaveAttribute("aria-label", "Ore: Built");
  expect(panel).toHaveTextContent("Machines1 / 2");
  // All that would edit does nothing.
  fireEvent.doubleClick(pane);
  rightClick(pane);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  await userEvent.keyboard("{Delete}{Control>}a{/Control}{Delete}");
  expect(planNow().nodes).toHaveLength(3);
  expect(document.querySelector("[data-id=ore] input")).toHaveAttribute(
    "inert",
  );

  // Opening an outpost does not check it off.
  click("out", "Outpost", 2);
  expect(built()).toEqual(["ore"]);
  element("plate").focus();
  await userEvent.keyboard("{Enter}");
  expect(built()).toEqual(["ore", "plate"]);
  await userEvent.keyboard("{Escape}");
  expect(element("out")).toHaveAttribute("aria-label", "Outpost: Built");

  // What is left leads back.
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(built()).toEqual(["ore"]);
  await userEvent.click(within(panel).getByRole("button", { name: /Press/ }));
  await userEvent.click(
    within(panel).getByRole("button", { name: /Iron Plate/ }),
  );
  expect(
    document.querySelector("[data-id=plate] [data-highlight]"),
  ).toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "Done" }));
  expect(panel).not.toBeInTheDocument();
  expect(document.querySelector("[data-built]")).toBeNull();
});

test("tells in build mode what to place, and not outside it", async () => {
  stored = {
    ...oreAndPlate,
    nodes: oreAndPlate.nodes.map((n) => ({ ...n, limit: "9/4" })),
  };
  const [ore, plate] = stored.nodes.map((n) => n.id);
  const [from, to] = [ore, plate].map((id) => ({ node: id, port: 0 }));
  stored.connections = [{ id: "line", from, to, part: "Ore" }];
  numbers = {
    ...noNumbers,
    values: { [ore]: "9/4", [plate]: "9/4" },
    flows: { line: "1300" },
    ports: { [`${ore}:out:0`]: "45", [`${plate}:out:0`]: "7" },
  };
  const machine = { clock: "100", power: null, inputPoints: "0" };
  const summed = { ...machine, count: "9/4", outputPoints: "0", cost: [] };
  invoke.mockImplementation(async (command: string, args?: never) =>
    command === "plan_summary"
      ? { nodes: { [ore]: summed, [plate]: summed }, parts: [] }
      : backend(command, args),
  );
  await canvas();
  const text = (id: string) =>
    document.querySelector(`.react-flow__node[data-id="${id}"]`)!.textContent;
  expect(text(ore)).toContain("2.25");

  act(() => usePlanStore.setState({ building: true }));
  expect(text(ore)).toContain("3×75%");
  expect(text(ore)).toContain("each 15/min");
  expect(text(plate)).toContain("each ≈2.33/min");
  expect(text(ore)).not.toContain("2.25");
  // jsdom draws no lines: as the list has it.
  const panel = screen.getByRole("complementary", { name: "Build mode" });
  await userEvent.click(within(panel).getByRole("button", { name: /^Ore/ }));
  expect(within(panel).getByText("2× Mk.5")).toBeInTheDocument();

  act(() => usePlanStore.setState({ building: false }));
  expect(text(ore)).toContain("2.25");
});

test("shows in build mode what the lines of a group carry together", async () => {
  const [ore, plate] = oreAndPlate.nodes;
  stored = {
    ...oreAndPlate,
    nodes: [ore, plate, { ...plate, id: "second", y: plate.y + 200 }],
    connections: [plate.id, "second"].map((id) => ({
      id: `to ${id}`,
      from: { node: ore.id, port: 0 },
      to: { node: id, port: 0 },
      part: "Ore",
    })),
  };
  const flows = { [`to ${plate.id}`]: "45", "to second": "45" };
  numbers = { ...noNumbers, flows };
  await canvas();
  expect(screen.queryByTitle(/^Total of this group/)).not.toBeInTheDocument();

  act(() => usePlanStore.setState({ building: true }));
  const total = screen.getByTitle(/^Total of this group: 90\/min Ore/);
  expect(total).toHaveTextContent("Mk.290/min");
  // It is no line to check off.
  await userEvent.click(total);
  expect(planNow().connections.some((c) => c.built)).toBe(false);
  const panel = screen.getByRole("complementary", { name: "Build mode" });
  await userEvent.click(
    within(panel).getByRole("button", { name: /^Ore.*2×/ }),
  );
  expect(
    within(panel).getByText("Total of this group: 90/min"),
  ).toBeInTheDocument();
});

test("shares the factory with a code, and stops again", async () => {
  stored = oreAndPlate;
  invoke.mockImplementation(async (command: string, args?: never) => {
    if (command === "share_start") {
      return { code: "sfdcode", local: true };
    }
    if (command === "share_next") return new Promise(() => {});
    return backend(command, args);
  });
  await canvas();
  const button = screen.getByRole("button", { name: /^Share with a friend/ });
  await userEvent.click(button);
  const panel = screen.getByRole("dialog", { name: "Share with a friend" });
  await userEvent.click(within(panel).getByText("Make an invite code"));
  expect(within(panel).getByRole("status")).toHaveTextContent("Waiting");
  expect(within(panel).getByLabelText("Invite code")).toHaveValue("sfdcode");
  expect(within(panel).getByText(/from the same network/)).toBeVisible();

  // It goes on while the panel is closed.
  await userEvent.keyboard("{Escape}");
  expect(panel).not.toBeInTheDocument();
  expect(button).toHaveAccessibleName(/Waiting for your friend/);
  await userEvent.click(button);
  await userEvent.click(screen.getByText("Stop sharing"));
  expect(screen.getByText("Make an invite code")).toBeInTheDocument();
});

test("says what is wrong with a code", async () => {
  invoke.mockImplementation(async (command: string, args?: never) => {
    if (command === "share_join") throw { kind: "badCode", message: "" };
    return backend(command, args);
  });
  await canvas();
  await menu("Share with a friend…");
  const field = screen.getByLabelText("Invite code");
  await userEvent.type(field, "hello{Enter}");
  const panel = screen.getByRole("dialog");
  expect(within(panel).getByRole("status")).toHaveTextContent("not an invite");
  expect(field).toHaveValue("hello");
});

test("does not trip over a machine that a friend deletes", async () => {
  stored = oreAndPlate;
  const view = await canvas();
  usePlanStore.setState({ building: true });
  await act(async () => {});
  const machine = view
    .closest(".react-flow")!
    .querySelector('.react-flow__node[data-id="ore"]')!;
  rightClick(machine);
  expect(screen.getByText("Mark as built")).toBeInTheDocument();
  act(() =>
    usePlanStore.setState({
      plan: removeNodes(oreAndPlate, new Map(), new Set(["ore"])),
    }),
  );
  expect(screen.queryByText("Mark as built")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Menu" })).toBeInTheDocument();
});

test("gives a guest nothing to save or import", async () => {
  stored = oreAndPlate;
  await canvas();
  const history = { canUndo: true, canRedo: false };
  const none = () => {};
  act(() =>
    usePlanStore.setState({
      plan: emptyPlan,
      shared: { guest: true, ...history, step: none, undo: none, redo: none },
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  const item = (name: RegExp) => screen.getByRole("menuitem", { name });
  for (const name of [/^Save/, /^Import file/, /^Import backup/, /^Redo/]) {
    expect(item(name)).toBeDisabled();
  }
  expect(item(/^Undo/)).toBeEnabled();
  expect(item(/^Export…/)).toBeEnabled();
});

/** The hall holds a shed, and that holds the plate. Another one is beside it. */
const nested: Plan = {
  ...emptyPlan,
  nodes: [
    node("hall", specialKind("outpost")),
    node("yard", specialKind("outpost")),
    { ...node("shed", specialKind("outpost")), parent: "hall" },
    { ...node("plate", specialKind("sink")), parent: "shed" },
  ].map((n) =>
    n.kind.type === "outpost"
      ? { ...n, kind: { ...n.kind, title: `The ${n.id}` } }
      : n,
  ),
};

test("shows in which outpost the friend is, and goes there", async () => {
  stored = nested;
  await canvas();
  const friendIn = (level: string | null) =>
    act(() =>
      useShareStore.setState({
        status: "connected",
        friend: { level, at: { x: 5, y: 5 } },
      }),
    );
  const marked = () => screen.queryByText("Friend is inside");
  const path = () => screen.getByRole("navigation", { name: "Path" });

  friendIn(null);
  expect(screen.getByText("Friend")).toBeInTheDocument();
  // However deep it is.
  for (const level of ["hall", "shed"]) {
    friendIn(level);
    expect(marked()).toBeInTheDocument();
  }
  // One that is gone, or not here yet.
  friendIn("unknown");
  expect(marked()).not.toBeInTheDocument();

  friendIn("shed");
  await userEvent.click(
    screen.getByRole("button", { name: /^Share with a friend/ }),
  );
  expect(
    screen.getByText("Your friend is in: Factory / The hall / The shed"),
  ).toBeInTheDocument();
  await userEvent.click(
    screen.getByRole("button", { name: "Go to your friend" }),
  );
  expect(usePlanStore.getState().view.level).toBe("shed");
  expect(within(path()).queryByText("Friend")).not.toBeInTheDocument();
  expect(screen.getByText("Friend")).toBeInTheDocument();
  expect(marked()).not.toBeInTheDocument();

  // Further up, or off to the side: the way there starts on the path.
  friendIn("hall");
  expect(
    within(path()).getByRole("button", { name: "The hall Friend" }),
  ).toBeInTheDocument();
  friendIn("yard");
  expect(
    within(path()).getByRole("button", { name: "Factory Friend" }),
  ).toBeInTheDocument();

  // Nobody knows where that is, so there is no way to it.
  friendIn("unknown");
  expect(within(path()).queryByText("Friend")).not.toBeInTheDocument();
  expect(screen.queryByText(/Your friend is in/)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Go to your friend" }),
  ).not.toBeInTheDocument();
  expect(usePlanStore.getState().view.level).toBe("shed");
});

test("edits nothing while drawing", async () => {
  stored = oreAndPlate;
  const pane = await canvas();
  const { plan } = usePlanStore.getState();
  const ore = pane
    .closest(".react-flow")!
    .querySelector<HTMLElement>('.react-flow__node[data-id="ore"]')!;
  const selected = () =>
    document.querySelectorAll(".react-flow__node.selected").length;
  editMenu("selectAll");
  expect(selected()).toBe(2);
  const text = clipboard("copy", pane);

  const tool = screen.getByRole("button", { name: "Draw" });
  await userEvent.click(tool);
  expect(selected()).toBe(0);
  await userEvent.keyboard("{Delete}{Backspace}");
  editMenu("selectAll");
  await userEvent.keyboard("{Control>}a{/Control}{Meta>}a{/Meta}{Delete}");
  expect(selected()).toBe(0);
  clipboard("cut", pane);
  clipboard("paste", pane, text);
  rightClick(pane);
  rightClick(ore);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  // By keyboard a machine still gets the focus, and a field the text.
  act(() => ore.focus());
  await userEvent.keyboard("{Enter}{ArrowRight}{Delete}");
  await userEvent.type(screen.getByLabelText("Limit: Ore"), "5");
  await act(async () => {});
  expect(planNow()).toBe(plan);
  expect(screen.getByRole("button", { name: "Tidy up layout" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  expect(screen.getByRole("button", { name: "Optimiser" })).toBeDisabled();
  for (const name of [/^Cut/, /^Paste/, /^Select all/]) {
    expect(screen.getByRole("menuitem", { name })).toBeDisabled();
  }

  // The first one closes the menu.
  await userEvent.keyboard("{Escape}");
  expect(tool).toHaveAttribute("aria-pressed", "true");
  await userEvent.keyboard("{Escape}");
  expect(tool).toHaveAttribute("aria-pressed", "false");
  editMenu("selectAll");
  await userEvent.keyboard("{Delete}");
  await act(async () => {});
  expect(planNow().nodes).toEqual([]);
});

test("draws on the canvas, and leaves the factory alone", async () => {
  stored = oreAndPlate;
  const pane = await canvas();
  const machine = pane
    .closest(".react-flow")!
    .querySelector('.react-flow__node[data-id="ore"]')!;
  const own = () => useDrawStore.getState().own;
  const { plan } = usePlanStore.getState();
  const mouse = { button: 0, isPrimary: true, pointerId: 1 };
  const drag = (target: Element) => {
    fireEvent.pointerDown(target, { ...mouse, clientX: 10, clientY: 10 });
    // Without the tool React Flow gets it, which jsdom is no match for.
    if (useDrawStore.getState().drawing) fireEvent.mouseDown(target);
    for (const clientX of [11, 20, 30]) {
      const held = { ...mouse, buttons: 1, clientX, clientY: 10 };
      fireEvent.pointerMove(target, held);
    }
    fireEvent.pointerUp(target, mouse);
    fireEvent.click(target);
  };
  const pressed = vi.fn();
  machine.addEventListener("mousedown", pressed);
  drag(pane);
  expect(own()).toEqual([]);

  const tool = screen.getByRole("button", { name: "Draw" });
  await userEvent.click(tool);
  expect(tool).toHaveAttribute("aria-pressed", "true");
  drag(pane);
  drag(machine);
  fireEvent.doubleClick(pane);
  // The first move was too small to count.
  expect(own().map((s) => s.points.length / 2)).toEqual([3, 3]);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(pressed).not.toHaveBeenCalled();

  await userEvent.keyboard("{Control>}z{/Control}{Meta>}z{/Meta}");
  expect(own()).toHaveLength(1);
  await userEvent.click(
    screen.getByRole("button", { name: "Undo your last drawing" }),
  );
  expect(own()).toHaveLength(0);
  drag(pane);
  await userEvent.click(
    screen.getByRole("button", { name: "Clear your drawings on this canvas" }),
  );
  expect(own()).toHaveLength(0);
  expect(usePlanStore.getState()).toMatchObject({ plan, past: [] });

  // One that is taken back halfway stays away: the rest is a new one.
  const move = (clientX: number) =>
    fireEvent.pointerMove(pane, { ...mouse, buttons: 1, clientX, clientY: 0 });
  fireEvent.pointerDown(pane, { ...mouse, clientX: 0, clientY: 0 });
  move(10);
  const [{ id }] = own();
  await userEvent.keyboard("{Control>}z{/Control}{Meta>}z{/Meta}");
  expect(own()).toHaveLength(0);
  move(20);
  move(30);
  fireEvent.pointerUp(pane, mouse);
  expect(own()).toHaveLength(1);
  expect(own()[0].id).not.toBe(id);
  expect(own()[0].points).toHaveLength(4);
  await userEvent.click(
    screen.getByRole("button", { name: "Undo your last drawing" }),
  );

  drag(pane);
  await userEvent.keyboard("{Escape}");
  expect(tool).toHaveAttribute("aria-pressed", "false");
  // What was drawn stays, and the mouse does what it did before.
  expect(own()).toHaveLength(1);
  drag(pane);
  expect(own()).toHaveLength(1);
  fireEvent.doubleClick(pane);
  expect(screen.getByRole("dialog", { name: "Add machine" })).toBeVisible();
});

test.each([75, 120, 175])(
  "shows and draws the same places when machines are drawn at %i%%",
  async (factorySize) => {
    const [ore, plate] = oreAndPlate.nodes;
    // Close together, so that the canvas has to move them apart.
    const nodes = [ore, { ...plate, x: 0, y: 60 }];
    stored = { ...oreAndPlate, nodes, connections: [] };
    const pane = await canvas();
    act(() => useSettingsStore.getState().change({ factorySize }));
    const size = (factorySize / 100) * 1.2;
    /** The middle of each machine, on the plan and as drawn. */
    const [from, to] = nodes.map(({ id, x, y }, i) => {
      const { width, height, lift } = boxOf("recipe", i, 1);
      const [left, top] = document
        .querySelector<HTMLElement>(`[data-id="${id}"]`)!
        .style.transform.match(/-?[\d.]+/g)!
        .map(Number);
      return {
        plan: { x: x + width / 4, y: y + (height / 2 - lift) / 2 },
        drawn: { x: left + (width * size) / 2, y: top + (height * size) / 2 },
      };
    });
    const apart = (to.drawn.y - from.drawn.y) / (to.plan.y - from.plan.y);
    if (factorySize === 75) expect(apart).toBeCloseTo(2);
    else expect(apart).toBeGreaterThan(2.1);

    act(() => {
      useShareStore.setState({
        status: "connected",
        friend: { level: null, at: to.plan },
      });
      const points = [from.plan.x, from.plan.y, to.plan.x, to.plan.y];
      useDrawStore.setState({ friend: [{ id: "line", level: null, points }] });
    });
    const numbers = (text: string) => text.match(/-?[\d.]+/g)!.map(Number);
    const pointer = screen.getByText("Friend").parentElement!;
    const shown = [
      ...numbers(pointer.style.translate),
      ...numbers(
        document.querySelector("[data-player=guest] path")!.getAttribute("d")!,
      ),
    ];
    [to, from, to].forEach(({ drawn }, i) => {
      expect(shown[2 * i]).toBeCloseTo(drawn.x);
      expect(shown[2 * i + 1]).toBeCloseTo(drawn.y);
    });

    // And back: from one machine to the other gives their places on the plan.
    act(() => useDrawStore.setState({ drawing: true }));
    const { transform } = document.querySelector<HTMLElement>(
      ".react-flow__viewport",
    )!.style;
    const [left, top, zoom] = numbers(transform);
    const at = ({ drawn }: typeof from) => ({
      button: 0,
      buttons: 1,
      isPrimary: true,
      pointerId: 1,
      clientX: left + drawn.x * zoom,
      clientY: top + drawn.y * zoom,
    });
    fireEvent.pointerDown(pane, at(from));
    fireEvent.pointerMove(pane, at(to));
    fireEvent.pointerUp(pane, at(to));
    const [{ points }] = useDrawStore.getState().own;
    [from.plan.x, from.plan.y, to.plan.x, to.plan.y].forEach((v, i) =>
      expect(Math.abs(points[i] - v)).toBeLessThan(0.1),
    );
  },
);

/** Drags the ore a bit to the right, without letting go. */
async function dragOre(open = true) {
  if (open) {
    stored = { ...oreAndPlate, connections: [] };
    await canvas();
  }
  mouse("mouseDown", screen.getByAltText("Ore"), 0);
  for (const x of [20, 40, 60]) mouse("mouseMove", window, x);
}

test("taking the pencil during a drag leaves nothing held", async () => {
  await dragOre();
  const { nodes } = planNow();
  const pencil = (drawing: boolean) =>
    act(() => useDrawStore.setState({ drawing }));
  const at = () => planNow().nodes[0].x;

  pencil(true);
  mouse("mouseMove", window, 90);
  expect(planNow().nodes).toEqual(nodes);
  mouse("mouseUp", window, 90);
  expect(document.querySelector("[data-busy]")).toBeNull();
  pencil(false);
  const before = at();
  await dragOre(false);
  mouse("mouseUp", window, 60);
  expect(at()).toBeGreaterThan(before);

  // The same when a friend deletes what is dragged.
  await dragOre(false);
  pencil(true);
  const { update } = usePlanStore.getState();
  act(() => update((p) => ({ ...p, nodes: p.nodes.slice(1) })));
  expect(document.querySelector("[data-busy]")).toBeNull();
  fireEvent.pointerUp(window);
  mouse("mouseUp", window, 60);
  await act(() => new Promise((done) => setTimeout(done)));
  pencil(false);
  act(() => update((p) => ({ ...p, nodes })));
  const again = at();
  await dragOre(false);
  mouse("mouseUp", window, 60);
  expect(at()).toBeGreaterThan(again);
});

test("another factory comes without the drawings of the last one", async () => {
  await canvas();
  const stroke = { level: null, points: [1, 1] };
  act(() =>
    useDrawStore.setState({
      own: [{ ...stroke, id: "own" }],
      friend: [{ ...stroke, id: "friend" }],
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Menu" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Import file…" }));
  await act(async () => {});
  expect(planNow().nodes).toHaveLength(2);
  expect(useDrawStore.getState()).toMatchObject({ own: [], friend: [] });
});

test("tells who draws that the friend's older app does not show it", async () => {
  await canvas();
  act(() => useShareStore.setState({ status: "connected", blind: true }));
  await userEvent.click(screen.getByRole("button", { name: "Draw" }));
  expect(screen.getByRole("alert")).toHaveTextContent(/older version/);
});
