import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type * as Commands from "../ipc/commands";
import type { RecipeList, ShareEvent } from "../ipc/types";
import { addNode, removeNodes, specialKind } from "../plan/operations";
import { tidy } from "../plan/tidy";
import type { Plan } from "../plan/types";

vi.mock("../lib/log", () => ({ logErr: vi.fn() }));

/** The backend of one app, with a line to that of the other. */
class Backend {
  other: Backend | null = null;
  /** What the app's own file holds, and what goes there on quitting. */
  file: Plan | null = null;
  draft: Plan | null = null;
  exported: Plan | null = null;
  failing = false;
  private events: ShareEvent[] = [];
  private waiting: ((event: ShareEvent) => void) | null = null;

  tell(event: ShareEvent) {
    const waiting = this.waiting;
    this.waiting = null;
    if (waiting) waiting(event);
    else this.events.push(event);
  }

  commands(): Partial<typeof Commands> {
    return {
      planSave: (plan) => {
        if (this.failing) return Promise.reject(new Error("disk full"));
        this.file = this.draft = plan;
        return Promise.resolve();
      },
      planSync: (plan) => {
        this.draft = plan;
        return Promise.resolve();
      },
      planExport: (plan) => {
        this.exported = plan;
        return Promise.resolve();
      },
      shareStart: () => Promise.resolve({ code: "code", local: false }),
      shareJoin: (code) => {
        if (code !== "code")
          return Promise.reject({ kind: "badCode", message: "" });
        connectBoth(this);
        return Promise.resolve();
      },
      shareSend: async (message) => {
        await Promise.resolve();
        this.other?.tell({ type: "message", body: message.slice() });
      },
      shareNext: () =>
        new Promise((resolve) => {
          const next = this.events.shift();
          if (next) resolve(next);
          else this.waiting = resolve;
        }),
      shareStop: () => {
        const { other } = this;
        if (other) other.other = null;
        this.other = null;
        other?.tell(
          this === host
            ? { type: "ended", reason: "stopped" }
            : { type: "left" },
        );
        this.tell({ type: "ended", reason: "stopped" });
        return Promise.resolve();
      },
    };
  }
}

let host: Backend;
let guest: Backend;

function connectBoth(joining: Backend) {
  host.other = joining;
  joining.other = host;
  host.tell({ type: "connected" });
  joining.tell({ type: "connected" });
}

/** The connection goes, and both notice. */
function cut() {
  host.other = guest.other = null;
  host.tell({ type: "lost" });
  guest.tell({ type: "lost" });
}

/** An app of its own: each has its own copy of all the stores. */
async function app(backend: Backend, plan: Plan, recipes = "Ore") {
  vi.resetModules();
  vi.doMock("../ipc/commands", async (original) => ({
    ...(await original<typeof Commands>()),
    ...backend.commands(),
  }));
  const { usePlanStore } = await import("./planStore");
  const { useFileStore, keepSaved } = await import("./fileStore");
  const { useShareStore, pointAt } = await import("./shareStore");
  const { useRecipeStore } = await import("./recipeStore");
  const list = { recipes: [recipes], machines: [] } as unknown as RecipeList;
  useRecipeStore.setState({ list });
  usePlanStore.getState().reset(plan);
  useFileStore.setState({ ready: true });
  keepSaved();
  const store = usePlanStore.getState;
  return {
    store,
    share: useShareStore.getState,
    file: useFileStore.getState,
    pointAt,
    ids: () => store().plan.nodes.map((n) => n.id),
    add: (id: string) =>
      store().update((p) => addNode(p, id, specialKind("sink"), 0, 0)),
  };
}

const sink = (id: string): Plan => ({
  version: 1,
  nodes: [{ id, parent: null, x: 0, y: 0, limit: "", kind: { type: "sink" } }],
  connections: [],
});

type App = Awaited<ReturnType<typeof app>>;
let a: App;
let b: App;
const wait = (ms = 200) => vi.advanceTimersByTimeAsync(ms);

/** Hashing the game data is real work, so it does not wait for the clock. */
const until = (ok: () => boolean) =>
  vi.waitFor(async () => {
    await wait(10);
    expect(ok()).toBe(true);
  });

async function together() {
  void a.share().start();
  await until(() => a.share().status === "waiting");
  void b.share().join("code");
  await until(() => b.share().status === "connected");
  await until(() => a.share().status === "connected");
}

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  [host, guest] = [new Backend(), new Backend()];
  a = await app(host, sink("ours"));
  b = await app(guest, sink("mine"));
});
afterEach(() => vi.useRealTimers());

test("shows each change on both sides, and keeps the guest's own plan", async () => {
  b.add("later");
  const own = b.store().plan;
  const past = b.store().past;
  await together();
  expect(b.ids()).toEqual(["ours"]);
  expect(guest.file).toEqual(own);

  a.add("a");
  b.add("b");
  await wait();
  expect(a.ids()).toEqual(["ours", "a", "b"]);
  expect(b.store().plan).toEqual(a.store().plan);
  // The host saves both, the guest none of it.
  expect(host.draft).toEqual(a.store().plan);
  await b.file().save();
  expect(guest.file).toEqual(own);
  expect(guest.draft).toEqual(own);

  b.share().stop();
  await wait(2000);
  expect(b.store()).toMatchObject({ plan: own, past, shared: null });
  expect(b.share()).toMatchObject({ status: "off", reason: "youLeft" });
  expect(a.share()).toMatchObject({ status: "waiting", reason: "friendLeft" });
  expect(a.ids()).toEqual(["ours", "a", "b"]);
  // What they built can still be kept.
  await b.file().exportFile(b.share().copy!);
  expect(guest.exported).toEqual(a.store().plan);
});

test("undoes only the own changes, by the usual steps", async () => {
  await together();
  a.add("a");
  await wait();
  b.add("b");
  for (const x of [1, 2, 3]) {
    b.store().update(
      (p) => ({ ...p, nodes: p.nodes.map((n) => ({ ...n, x })) }),
      "move",
    );
    await wait();
  }
  b.store().endGroup();
  expect(a.store().shared).toMatchObject({ canUndo: true, canRedo: false });
  b.store().undo();
  await wait();
  expect(a.store().plan.nodes.map((n) => n.x)).toEqual([0, 0, 0]);
  b.store().undo();
  await wait();
  expect(a.ids()).toEqual(["ours", "a"]);
  expect(b.store().shared).toMatchObject({ canUndo: false, canRedo: true });
  b.store().undo();
  b.store().redo();
  await wait();
  expect(a.ids()).toEqual(["ours", "a", "b"]);
  a.store().undo();
  await wait();
  expect(b.ids()).toEqual(["ours", "b"]);
});

test("brings together what both did while the line was gone", async () => {
  await together();
  cut();
  await wait();
  expect(a.share().status).toBe("reconnecting");
  expect(b.share().status).toBe("reconnecting");
  a.add("a");
  b.add("b");
  b.store().update((p) => removeNodes(p, new Set(["ours"])));
  await wait();
  connectBoth(guest);
  await until(() => b.share().status === "connected");
  await until(() => a.ids().length === 2);
  await until(() => b.ids().length === 2);
  expect(a.ids()).toEqual(expect.arrayContaining(["a", "b"]));
  expect(b.store().plan).toEqual(a.store().plan);
});

test("shows a tidied canvas on both sides, as one step", async () => {
  await together();
  a.add("later");
  await wait();
  const before = a.store().plan;
  const off = { on: false, x: 10, y: 10 };
  const grids = { machines: off, waypoints: off };
  const sizes = { label: { width: 0, height: 0 }, loop: 0, box: () => null };
  a.store().update((p) => tidy(p, new Map(), null, grids, sizes));
  await wait();
  const { nodes } = b.store().plan;
  expect(nodes).toEqual(a.store().plan.nodes);
  expect(nodes[0]).not.toMatchObject({ x: nodes[1].x, y: nodes[1].y });
  a.store().undo();
  await wait();
  expect(b.store().plan.nodes).toEqual(before.nodes);
});

test("tells where the mouse of the friend is", async () => {
  await together();
  b.pointAt({ level: null, at: { x: 1, y: 1 } });
  b.pointAt({ level: "hall", at: { x: 3, y: 4 } });
  await wait();
  expect(a.share().friend).toEqual({ level: "hall", at: { x: 3, y: 4 } });
  cut();
  await wait();
  expect(a.share().friend).toBeNull();
});

test("says why it does not work", async () => {
  await b.share().join("nonsense");
  expect(b.share()).toMatchObject({ status: "off", reason: "badCode" });
  expect(b.ids()).toEqual(["mine"]);

  // Nothing takes the place of a plan that is not safe.
  b.add("unsaved");
  guest.failing = true;
  await b.share().join("code");
  expect(b.share().reason).toBe("notSaved");
  expect(b.ids()).toEqual(["mine", "unsaved"]);
});

test("ends on both sides when the game data differ", async () => {
  b = await app(guest, sink("mine"), "Other ore");
  void a.share().start();
  await until(() => a.share().status === "waiting");
  void b.share().join("code");
  await until(() => a.share().reason === "gameData");
  await until(() => b.share().reason === "gameData");
  expect(a.ids()).toEqual(["ours"]);
  expect(b.ids()).toEqual(["mine"]);
  expect(a.store().shared).toBeNull();
});

test("survives nonsense from the friend", async () => {
  await together();
  const own = a.store().plan;
  for (const body of [
    new Uint8Array(),
    new Uint8Array([99, 1, 2]),
    new Uint8Array([4, ...new TextEncoder().encode('{"at":{"x":"1"}}')]),
  ]) {
    host.tell({ type: "message", body });
  }
  await wait();
  expect(a.share()).toMatchObject({ status: "connected" });
  expect(a.share().friend).toEqual({ level: null, at: null });
  host.tell({ type: "message", body: new Uint8Array([3, 255, 255, 255, 1]) });
  await wait(2000);
  expect(a.share()).toMatchObject({ status: "off", reason: "failed" });
  expect(a.store().plan).toEqual(own);
  expect(b.ids()).toEqual(["mine"]);
});

test("a call that is called off changes nothing", async () => {
  a.add("before");
  const { past } = a.store();
  const starting = a.share().start();
  a.share().stop();
  await starting;
  await wait(2000);
  expect(a.share()).toMatchObject({
    status: "off",
    invite: null,
    reason: null,
  });
  expect(a.store()).toMatchObject({ past, shared: null });
});
