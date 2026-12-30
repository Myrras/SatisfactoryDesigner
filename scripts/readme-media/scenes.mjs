// What every picture (PNG) and film (GIF) of the README shows: made-up factories only.
// `run` gets the window; for a picture it may return the part of the window to keep.
import { CODE } from "./backend.mjs";

// --- made-up factories
const node = (id, x, y, kind, more) => ({
  id,
  parent: null,
  x,
  y,
  limit: "",
  kind,
  ...more,
});
const recipe = (name, x, y, more) =>
  node(more?.id ?? name, x, y, { type: "recipe", recipe: name }, more);
const storage = (x, y) =>
  node("storage", x, y, { type: "storage", mode: "partiallyFull" });
const outpost = (id, title, x, y, blueprint = false) =>
  node(id, x, y, { type: "outpost", title, blueprint, inputs: 1, outputs: 1 });

/** `"a > b:1"` is from output 0 of a to input 1 of b; `'` is the inside of an outpost. */
const line = (path, part) => {
  const end = (text) => {
    const [, id, port, inside] = text.match(/^([^:']+)(?::(\d))?(')?$/);
    return { node: id, port: +(port ?? 0), ...(inside && { inside: true }) };
  };
  const [from, to] = path.split(" > ").map(end);
  return { id: path, from, to, part };
};
const factory = (nodes, lines) => ({
  version: 1,
  nodes,
  connections: lines.map(([path, part]) => line(path, part)),
});
const MINER = { machine: "Miner Mk.2", capacity: "Pure", ppm: true };

const FRAMES = factory(
  [
    recipe("Iron Ore", 0, 130, { ...MINER, id: "ore" }),
    recipe("Iron Ingot", 190, 130, { id: "ingot" }),
    recipe("Iron Plate", 400, 0, { id: "plate" }),
    recipe("Iron Rod", 400, 200, { id: "rod" }),
    recipe("Screw", 580, 130, { id: "screw" }),
    recipe("Reinforced Iron Plate", 760, 40, { id: "rip" }),
    recipe("Modular Frame", 950, 130, { id: "frame", limit: "5" }),
    storage(1130, 130),
  ],
  [
    ["ore > ingot", "Iron Ore"],
    ["ingot > plate", "Iron Ingot"],
    ["ingot > rod", "Iron Ingot"],
    ["plate > rip", "Iron Plate"],
    ["rod > screw", "Iron Rod"],
    ["screw > rip:1", "Screw"],
    ["rip > frame", "Reinforced Iron Plate"],
    ["rod > frame:1", "Iron Rod"],
    ["frame > storage", "Modular Frame"],
  ],
);

const SMALL = factory(
  [
    recipe("Iron Ingot", 0, 60, { id: "ingot", limit: "3" }),
    recipe("Iron Plate", 230, 150, { id: "plate" }),
    recipe("Cast Screw", 230, 0, { id: "screw" }),
    recipe("Reinforced Iron Plate", 470, 70, { id: "rip" }),
  ],
  [
    ["ingot > plate", "Iron Ingot"],
    ["ingot > screw", "Iron Ingot"],
    ["plate > rip", "Iron Plate"],
    ["screw > rip:1", "Screw"],
  ],
);

const COMPACT = factory(
  [
    recipe("Iron Ore", 0, 80, { ...MINER, id: "ore" }),
    recipe("Iron Ingot", 150, 80, { id: "ingot" }),
    recipe("Iron Plate", 330, 0, { id: "plate" }),
    recipe("Cast Screw", 330, 160, { id: "screw" }),
    recipe("Reinforced Iron Plate", 510, 70, { id: "rip", limit: "3" }),
    storage(690, 80),
  ],
  [
    ["ore > ingot", "Iron Ore"],
    ["ingot > plate", "Iron Ingot"],
    ["ingot > screw", "Iron Ingot"],
    ["plate > rip", "Iron Plate"],
    ["screw > rip:1", "Screw"],
    ["rip > storage", "Reinforced Iron Plate"],
  ],
);

/** The same factory, put down without a plan. */
const MESSY = {
  ...COMPACT,
  nodes: COMPACT.nodes.map((n) => {
    const [x, y] = {
      ore: [230, 220],
      ingot: [0, 40],
      plate: [440, 200],
      screw: [220, 80],
      rip: [600, 110],
      storage: [400, 0],
    }[n.id];
    return { ...n, x, y };
  }),
};

const CABLES = factory(
  [
    recipe("Copper Ingot", 0, 0, { id: "ingot", limit: "4" }),
    recipe("Wire", 200, 0, { id: "wire" }),
    recipe("Cable", 400, 0, { id: "cable" }),
  ],
  [
    ["ingot > wire", "Copper Ingot"],
    ["wire > cable", "Wire"],
  ],
);

const COUPLE = factory(
  [
    recipe("Copper Ingot", 0, 0, { id: "ingot", limit: "4" }),
    recipe("Wire", 200, 0, { id: "wire" }),
  ],
  [["ingot > wire", "Copper Ingot"]],
);

const SMELTERS = factory(
  [
    recipe("Iron Ore", 0, 0, {
      id: "ore",
      limit: "480",
      ppm: true,
      machine: "Miner Mk.3",
    }),
    outpost("block", "Smelter block", 190, 0, true),
    storage(400, 0),
    recipe("Iron Ingot", 0, 0, { id: "ingot", limit: "4", parent: "block" }),
  ],
  [
    ["ore > block", "Iron Ore"],
    ["block > storage", "Iron Ingot"],
    ["block' > ingot", "Iron Ore"],
    ["ingot > block'", "Iron Ingot"],
  ],
);

const OUTPOST = factory(
  [
    outpost("cables", "Cables", 0, 0),
    storage(200, 0),
    recipe("Wire", 0, 0, { id: "wire", limit: "8", parent: "cables" }),
    recipe("Cable", 180, 0, { id: "cable", parent: "cables" }),
  ],
  [
    ["cables > storage", "Cable"],
    ["cables' > wire", "Copper Ingot"],
    ["wire > cable", "Wire"],
    ["cable > cables'", "Cable"],
  ],
);

const place = (id, title, x, y, inputs, outputs) =>
  node(id, x, y, { type: "outpost", title, blueprint: false, inputs, outputs });

/** Outposts that still have to go to their place on the map. */
const PLACES = factory(
  [
    place("iron", "Iron mine", -900, 1440, 0, 1),
    place("copper", "Copper mine", -900, 1640, 0, 1),
    place("base", "Main base", -420, 1530, 2, 1),
    place("depot", "Storage", 60, 1530, 1, 0),
    recipe("Iron Ore", 0, 0, { ...MINER, id: "ore", parent: "iron" }),
    recipe("Iron Ingot", 200, 0, { id: "ingot", parent: "iron" }),
    recipe("Copper Ore", 0, 0, { ...MINER, id: "ore2", parent: "copper" }),
    recipe("Copper Ingot", 200, 0, { id: "ingot2", parent: "copper" }),
    recipe("Iron Plate", 0, 0, { id: "plate", parent: "base" }),
    recipe("Wire", 0, 120, { id: "wire", parent: "base" }),
    recipe("Stitched Iron Plate", 200, 60, {
      id: "rip",
      limit: "4",
      parent: "base",
    }),
    { ...storage(0, 0), parent: "depot" },
  ],
  [
    ["ore > ingot", "Iron Ore"],
    ["ingot > iron'", "Iron Ingot"],
    ["iron > base", "Iron Ingot"],
    ["ore2 > ingot2", "Copper Ore"],
    ["ingot2 > copper'", "Copper Ingot"],
    ["copper > base:1", "Copper Ingot"],
    ["base' > plate", "Iron Ingot"],
    ["base:1' > wire", "Copper Ingot"],
    ["plate > rip", "Iron Plate"],
    ["wire > rip:1", "Wire"],
    ["rip > base'", "Reinforced Iron Plate"],
    ["base > depot", "Reinforced Iron Plate"],
    ["depot' > storage", "Reinforced Iron Plate"],
  ],
);

/** The same outposts, further apart. */
const SPREAD = {
  ...PLACES,
  nodes: PLACES.nodes.map((n) => {
    const [x, y] = {
      iron: [-1000, 200],
      copper: [-1000, 900],
      base: [200, 600],
      depot: [1200, 300],
    }[n.id] ?? [n.x, n.y];
    return { ...n, x, y };
  }),
};

const PROBLEMS = factory(
  [
    recipe("Iron Ore", 0, 40, { id: "ore", limit: "60", ppm: true }),
    recipe("Iron Ingot", 160, 40, { id: "ingot" }),
    recipe("Iron Rod", 330, 40, { id: "rod", limit: "8" }),
    recipe("Copper Ingot", 160, 200, { id: "copper" }),
    recipe("Wire", 330, 200, { id: "wire" }),
  ],
  [
    ["ore > ingot", "Iron Ore"],
    ["ingot > rod", "Iron Ingot"],
    ["copper > wire", "Copper Ingot"],
  ],
);

// --- pictures
const one = (name, more) =>
  factory([recipe(name, 0, 0, { id: "one", ...more })], []);

/** The menu of the only machine, and nothing else. */
const machineMenu = (more) => ({
  width: 900,
  height: 620,
  ...more,
  run: async (page) => {
    await page.click(await page.machine("one"), "right");
    return page.box(`document.querySelector("[role=menu]").parentElement`);
  },
});

const lines = (connectionStyle) => ({
  width: 760,
  height: 440,
  plan: SMALL,
  settings: { connectionStyle },
  run: () => ({ x: 0, y: 80, width: 760, height: 280 }),
});

/** Large enough that nothing is zoomed out, so that the sizes compare. */
const sizes = (settings) => ({
  width: 1300,
  height: 500,
  plan: COUPLE,
  settings,
  run: () => ({ x: 150, y: 115, width: 1000, height: 270 }),
});

const ROCKET_FUEL = {
  by: "available",
  products: [{ part: "Rocket Fuel", perMinute: "10", share: "100" }],
  available: { "Crude Oil": "480" },
};
const SOURCES = { ...ROCKET_FUEL, all: true, others: true };
const MK3 = { extraction: { Miner: { machine: "Miner Mk.3" } } };
/** The optimiser with this filled in, and what comes out. */
const optimiser = (height, form, settings) => ({
  width: 1300,
  height,
  settings,
  run: async (page) => {
    await page.click(await page.query('button[aria-label="Optimiser"]'));
    await page.js(`import("/src/state/optimiserStore.ts").then(async (m) => {
      const { change, run } = m.useOptimiserStore.getState();
      change(${JSON.stringify(form)});
      await run();
    })`);
    await page.hold(500);
    return page.box(`document.querySelector("[role=dialog]")`);
  },
});

export const PICTURES = {
  overview: { width: 1500, height: 540, plan: FRAMES },
  light: { width: 1000, height: 460, dark: false, plan: COMPACT },
  dutch: {
    width: 1000,
    height: 700,
    language: "nl",
    plan: COMPACT,
    run: async (page) => page.click(await page.button("Menu")),
  },
  "settings-machine": machineMenu({
    plan: one("Modular Frame", {
      limit: "4",
      clock: "150",
      shards: 1,
      title: "Frames for the depot",
    }),
  }),
  "settings-miner": machineMenu({
    plan: one("Iron Ore", { ...MINER, limit: "240" }),
  }),
  port: {
    width: 760,
    height: 320,
    plan: SMALL,
    run: async (page) => {
      await page.click(await page.port("rip", "in:1"));
      await page.move([700, 300]);
    },
  },
  "world-map-realistic": {
    width: 1000,
    height: 560,
    scale: 1.2,
    plan: SPREAD,
    settings: { worldMap: true, realisticMap: true },
  },
  blueprint: { width: 860, height: 300, plan: SMELTERS },
  "lines-curves": lines("curves"),
  "lines-direct": lines("direct"),
  "lines-2d": lines("2d"),
  "size-normal": sizes({}),
  "size-factories": sizes({ factorySize: 150 }),
  "size-waypoints": sizes({ waypointSize: 150 }),
  "size-icons": sizes({ iconSize: 150 }),
  optimiser: optimiser(860, {
    all: true,
    products: [
      { part: "Steel Beam", perMinute: "60" },
      { part: "Steel Pipe", perMinute: "30" },
      { part: "Encased Industrial Beam", perMinute: "6" },
    ],
  }),
  "optimiser-resources": optimiser(860, SOURCES, MK3),
  "optimiser-power": optimiser(
    940,
    {
      ...SOURCES,
      products: [{ part: "power:Rocket Fuel", perMinute: "1", share: "100" }],
    },
    MK3,
  ),
  "optimiser-advice": optimiser(700, ROCKET_FUEL),
  summary: {
    width: 1660,
    height: 760,
    plan: COMPACT,
    settings: { summary: { open: true, scope: "everything" } },
    run: (page) =>
      page.drag([
        [600, 700],
        [580, 700],
      ]),
  },
  problems: {
    width: 1400,
    height: 560,
    plan: PROBLEMS,
    run: async (page) => {
      await page.drag([
        [600, 520],
        [770, 530],
      ]);
      await page.click(await page.query('button[title="Problems"]'));
      await page.move(
        await page.query('.react-flow__node[data-id="copper"] [class*=mark]'),
      );
    },
  },
  import: {
    width: 960,
    height: 560,
    run: async (page) => {
      await page.click(await page.button("Menu"));
      await page.click(await page.button("Import file…"));
      await page.hold(800);
    },
  },
  settings: {
    width: 1000,
    height: 960,
    plan: COMPACT,
    settings: { checkUpdates: true },
    run: async (page) => {
      await page.click(await page.button("Menu"));
      await page.click(await page.button("Settings"));
      // Up to the third section: the whole screen is far too long.
      const panel = await page.box(`document.querySelector("[role=dialog]")`);
      const next = await page.box(`document.querySelector("#settings-layout")`);
      return { ...panel, height: next.y - panel.y - 12 };
    },
  },
};

// --- films
const ESCAPE = ["Escape", 27];

/** Round something, as with a pen. */
const loop = ([x, y], width, height) =>
  Array.from({ length: 19 }, (_, i) => {
    const angle = -2 + (i / 18) * 2 * Math.PI * 1.04;
    return [x + width * Math.cos(angle), y + height * Math.sin(angle)];
  });

async function join(host, guest) {
  await host.click(await host.button("Share with a friend: off"));
  await host.hold(500);
  await host.click(await host.button("Make an invite code"));
  await host.hold(900);
  await host.click(await host.button("Copy"));
  await host.hold(700);
  await guest.click(await guest.button("Share with a friend: off"));
  await guest.click(await guest.query('input[placeholder="Invite code"]'));
  await guest.paste(CODE);
  await guest.hold(500);
  await guest.click(await guest.button("Join"));
  await host.hold(1200);
}

const TWO = {
  width: 640,
  height: 520,
  scale: 1.25,
  windows: [{ who: "a" }, { who: "b", dark: false }],
};

export const FILMS = {
  place: {
    width: 1100,
    scale: 1.3,
    height: 500,
    run: async (page) => {
      const choose = async (search, name) => {
        await page.say("");
        await page.type(search);
        await page.click(await page.button(name));
        await page.hold(300);
      };
      await page.say("Double-click the floor to place a machine");
      await page.hold(700);
      await page.click([130, 250], "left", 2);
      await choose("iron ingot", "Iron Ingot");
      const ingot = await page.newest("Iron Ingot");
      await page.say("Drag from a port to add the next one");
      await page.drag([await page.port(ingot, "out:0"), [450, 130]]);
      await choose("iron plate", "Iron Plate");
      await page.drag([await page.port(ingot, "out:0"), [450, 340]]);
      await choose("screw", "Cast Screws");
      const plate = await page.newest("Iron Plate");
      const screw = await page.newest("Cast Screw");
      await page.drag([await page.port(plate, "out:0"), [810, 230]]);
      await choose("reinforced", "Reinforced Iron Plate");
      const rip = await page.newest("Reinforced Iron Plate");
      await page.say("Or drag from port to port");
      await page.drag([
        await page.port(screw, "out:0"),
        await page.port(rip, "in:1"),
      ]);
      await page.hold(400);
      await page.say("Type how many you want, and the rest follows");
      await page.click(await page.limit(rip));
      await page.type("2");
      await page.move([700, 420]);
      await page.hold(2200);
    },
  },
  limit: {
    width: 800,
    height: 340,
    plan: SMALL,
    run: async (page) => {
      await page.hold(600);
      const limit = await page.limit("ingot");
      await page.click(limit, "left", 3);
      await page.type("8");
      await page.hold(1500);
      await page.click(limit, "left", 3);
      await page.type("1.5");
      await page.move([400, 180]);
      await page.hold(1800);
    },
  },
  "reorder-ports": {
    width: 760,
    height: 340,
    plan: SMALL,
    run: async (page) => {
      await page.hold(700);
      const [x, y] = await page.port("rip", "in:1");
      await page.drag([await page.port("rip", "in:0"), [x, y + 4]]);
      await page.move([600, 290]);
      await page.hold(1500);
    },
  },
  outpost: {
    width: 960,
    height: 480,
    plan: COMPACT,
    run: async (page) => {
      await page.say("Drag with the right button to select");
      await page.hold(500);
      const [left, top] = await page.machine("plate");
      const [right] = await page.machine("rip");
      const [, bottom] = await page.machine("screw");
      await page.drag(
        [
          [left - 100, top - 70],
          [right + 30, bottom + 45],
        ],
        "right",
      );
      await page.say("Right-click, Group into outpost");
      await page.click(await page.machine("screw"), "right");
      await page.hold(300);
      await page.say("");
      await page.click(await page.button("Group into outpost"));
      await page.hold(500);
      const id = await page.newest("outpost");
      await page.click(await page.machine(id), "right");
      await page.click(await page.button("Rename"));
      await page.type("Reinforced plates");
      await page.press("Enter", 13);
      await page.hold(500);
      await page.say("Double-click to open it");
      await page.click(await page.machine(id), "left", 2);
      await page.hold(1800);
      await page.say("Click the path at the top to go back");
      await page.click(await page.button("Factory"));
      await page.hold(1500);
    },
  },
  "world-map": {
    width: 1000,
    height: 520,
    scale: 1.2,
    plan: PLACES,
    run: async (page) => {
      const bring = async (id, to) =>
        page.drag([await page.machine(id), to]);
      await page.hold(900);
      await page.click(await page.button("World map"));
      await page.say("Drag the outposts to where they are in the game");
      await page.hold(900);
      await bring("copper", [270, 420]);
      await bring("iron", [130, 130]);
      await bring("base", [560, 330]);
      await bring("depot", [840, 220]);
      await page.say("");
      await page.move([700, 480]);
      await page.hold(2000);
    },
  },
  tidy: {
    width: 1000,
    height: 420,
    plan: MESSY,
    run: async (page) => {
      await page.hold(1500);
      await page.click(await page.button("Tidy up layout"));
      await page.move([800, 380]);
      await page.hold(2500);
    },
  },
  waypoints: {
    width: 800,
    height: 380,
    plan: SMALL,
    run: async (page) => {
      const id = "plate > rip";
      const waypoint = (i) =>
        page.query(`[data-connection="${id}"][data-waypoint="${i}"]`);
      await page.say("Double-click the number on a line to add a waypoint");
      await page.hold(500);
      const [x, y] = await page.query(`[data-connection="${id}"]`);
      await page.click([x, y], "left", 2);
      await page.say("Drag it");
      await page.drag([await waypoint(0), [x + 10, y + 70]]);
      await page.click(await waypoint(0), "left", 2);
      await page.hold(300);
      await page.drag([await waypoint(1), [x + 90, y + 60]]);
      await page.move([120, 320]);
      await page.say("");
      await page.hold(1500);
    },
  },
  "build-mode": {
    width: 1160,
    height: 480,
    plan: COMPACT,
    // Clear of the panel.
    before: (page) =>
      page.drag([
        [580, 460],
        [880, 460],
      ]),
    run: async (page) => {
      const listed = (text) =>
        page.middle(
          `[...document.querySelectorAll("aside button")].find((b) => b.innerText.startsWith("${text}"))`,
        );
      await page.click(await page.button("Build mode"));
      await page.move([800, 440]);
      await page.say("How many to place, how fast, and on which belt");
      await page.hold(2200);
      await page.move(await page.query("[data-total]"));
      await page.say("Σ: what lines carry together, for the belt between them");
      await page.hold(2200);
      await page.say("Click what you have built");
      await page.hold(300);
      await page.click(await page.machine("ore"));
      await page.click(await page.query('[data-connection="ore > ingot"]'));
      await page.click(await page.machine("ingot"));
      await page.hold(400);
      await page.say("The panel shows what is left");
      await page.click(await listed("Constructor"));
      await page.hold(700);
      await page.click(await listed("Iron Plate"));
      await page.hold(1800);
    },
  },
  "copy-undo": {
    width: 800,
    height: 420,
    plan: CABLES,
    // Room for the copy.
    before: (page) =>
      page.drag([
        [400, 400],
        [400, 290],
      ]),
    run: async (page) => {
      await page.say("Drag with the right button to select");
      await page.hold(400);
      const [left, y] = await page.machine("ingot");
      const [right] = await page.machine("cable");
      await page.drag(
        [
          [left - 30, y - 70],
          [right + 20, y + 60],
        ],
        "right",
      );
      await page.say("⌘C or Ctrl+C: copy");
      await page.command("c", "copy");
      await page.hold(700);
      await page.move([left - 30, y + 150]);
      await page.say("⌘V or Ctrl+V: paste");
      await page.command("v", "paste");
      await page.hold(1500);
      await page.say("⌘Z or Ctrl+Z: undo");
      await page.command("z");
      await page.hold(1500);
    },
  },
  share: {
    ...TWO,
    windows: [
      { ...TWO.windows[0], plan: one("Copper Ingot", { limit: "2" }) },
      TWO.windows[1],
    ],
    before: (host) =>
      host.drag([
        [500, 440],
        [350, 400],
      ]),
    run: async (host, guest) => {
      await host.say("You");
      await guest.say("Your friend");
      await host.hold(700);
      await join(host, guest);
      await guest.press(...ESCAPE);
      await guest.drag([
        [500, 440],
        [350, 400],
      ]);
      await host.press(...ESCAPE);
      await host.move([300, 430]);
      await host.hold(600);
      await guest.drag([await guest.port("one", "out:0"), [390, 380]]);
      await guest.say("");
      await guest.type("wire");
      await guest.hold(600);
      await guest.click(await guest.button("Wire"));
      await guest.hold(500);
      await guest.say("Your friend");
      await guest.move([200, 450]);
      await host.hold(900);
      await host.click(await host.limit("one"), "left", 3);
      await host.type("6");
      await host.move([420, 440]);
      await host.hold(2000);
    },
  },
  "find-and-draw": {
    ...TWO,
    height: 440,
    windows: [{ ...TWO.windows[0], plan: OUTPOST }, TWO.windows[1]],
    before: async (host, guest) => {
      await join(host, guest);
      await guest.press(...ESCAPE);
      await host.press(...ESCAPE);
    },
    run: async (host, guest) => {
      await host.say("You");
      await guest.say("Your friend");
      await host.hold(500);
      await guest.click(await guest.machine("cables"), "left", 2);
      await guest.move(await guest.machine("cable"));
      await host.hold(1200);
      await host.click(await host.query('button[title="Share with a friend"]'));
      await host.hold(500);
      await host.click(await host.button("Go to your friend"));
      await host.press(...ESCAPE);
      await host.hold(700);
      await guest.click(await guest.button("Draw"));
      await guest.drag(loop(await guest.machine("cable"), 62, 52));
      await host.hold(2000);
    },
  },
};
