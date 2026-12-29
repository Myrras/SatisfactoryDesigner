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
async function app(backend: Backend, plan: Plan, fingerprint = "ab12") {
  vi.resetModules();
  vi.doMock("../ipc/commands", async (original) => ({
    ...(await original<typeof Commands>()),
    ...backend.commands(),
  }));
  const { usePlanStore } = await import("./planStore");
  const { useFileStore, keepSaved } = await import("./fileStore");
  const { useShareStore, pointAt, wipeDrawings } = await import("./shareStore");
  const { useRecipeStore } = await import("./recipeStore");
  const { useDrawStore } = await import("./drawStore");
  const list = { fingerprint } as RecipeList;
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
    wipeDrawings,
    pen: useDrawStore.getState,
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
  b.store().update((p) => removeNodes(p, new Map(), new Set(["ours"])));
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

const stroke = (id: string, points: number[], level: string | null = null) => ({
  id,
  level,
  points,
});
const seen = (app: App) => app.pen().friend;

test("shows what is drawn on the other side while it is drawn", async () => {
  await together();
  const { plan } = a.store();
  a.pen().draw(stroke("s", [1, 2]));
  await wait();
  expect(seen(b)).toEqual([stroke("s", [1, 2])]);
  // More of it, and one in an outpost.
  a.pen().draw(stroke("s", [3, 4]));
  a.pen().draw(stroke("s", [5, 6]));
  a.pen().draw(stroke("t", [7, 8], "hall"));
  b.pen().draw(stroke("mine", [9, 9]));
  await wait();
  const drawn = [stroke("s", [1, 2, 3, 4, 5, 6]), stroke("t", [7, 8], "hall")];
  expect(seen(b)).toEqual(drawn);
  expect(seen(a)).toEqual([stroke("mine", [9, 9])]);

  // Undo and clear are about the own ones on one level.
  a.pen().undo(null);
  await wait();
  expect(seen(b)).toEqual([drawn[1]]);
  expect(b.pen().own).toHaveLength(1);
  a.pen().clear("hall");
  await wait();
  expect(seen(b)).toEqual([]);

  // None of it is part of the factory, or of its steps.
  expect(a.store().plan).toBe(plan);
  expect(a.store().shared).toMatchObject({ canUndo: false });
  expect(JSON.stringify(host.draft ?? host.file)).not.toContain("points");
});

test("brings the drawings together again, and tidies them up at the end", async () => {
  // Drawn alone: the host's is for the guest too, the guest's own is not.
  a.pen().draw(stroke("before", [0, 0]));
  b.pen().draw(stroke("private", [0, 0]));
  await together();
  await wait();
  expect(seen(b)).toEqual([stroke("before", [0, 0])]);
  expect(seen(a)).toEqual([]);
  expect(b.pen().own).toEqual([]);

  cut();
  await wait();
  a.pen().clear(null);
  a.pen().draw(stroke("s", [1, 1]));
  b.pen().draw(stroke("t", [2, 2]));
  await wait();
  connectBoth(guest);
  await until(() => seen(a).length === 1 && seen(b)[0]?.id === "s");
  expect(seen(b)).toEqual([stroke("s", [1, 1])]);

  b.share().stop();
  await wait(2000);
  expect(b.pen()).toMatchObject({
    own: [stroke("private", [0, 0])],
    friend: [],
  });
  expect(a.pen()).toMatchObject({ own: [stroke("s", [1, 1])], friend: [] });
});

test("another factory of the host leaves no drawings of either", async () => {
  // Made before anyone was there: what the guest drew alone is not about it.
  void a.share().start();
  await until(() => a.share().status === "waiting");
  a.wipeDrawings();
  b.pen().draw(stroke("private", [0, 0]));
  await together();
  expect(b.pen().own).toEqual([]);

  const both = async () => {
    a.pen().draw(stroke("s", [1, 1]));
    b.pen().draw(stroke("t", [2, 2], "hall"));
    await wait();
    expect([seen(a).length, seen(b).length]).toEqual([1, 1]);
  };
  const none = () =>
    [a, b].every((x) => !x.pen().own.length && !x.pen().friend.length);
  await both();
  a.wipeDrawings();
  await wait();
  expect(none()).toBe(true);
  await both();

  // Also when the guest is away for a moment.
  cut();
  await wait();
  a.wipeDrawings();
  connectBoth(guest);
  await until(() => b.share().status === "connected");
  await wait();
  expect(none()).toBe(true);

  // A guest has no say over what the host drew.
  await both();
  const wipe = new TextEncoder().encode('{"wipe":true}');
  host.tell({ type: "message", body: new Uint8Array([5, ...wipe]) });
  await wait();
  expect(a.pen().own).toHaveLength(1);

  b.share().stop();
  await wait(2000);
  expect(b.pen().own).toEqual([stroke("private", [0, 0])]);
});

test("says so when the app of the friend knows no drawings", async () => {
  // What an older app sends first, and what it gets.
  const got: number[] = [];
  const [toHost, toGuest] = [host.tell.bind(host), guest.tell.bind(guest)];
  host.tell = (event) => {
    if (event.type === "message" && event.body[0] === 0) {
      const text = new TextDecoder().decode(event.body.subarray(1));
      const { data } = JSON.parse(text) as { data: string };
      const old = new TextEncoder().encode(JSON.stringify({ data }));
      return toHost({ type: "message", body: new Uint8Array([0, ...old]) });
    }
    toHost(event);
  };
  guest.tell = (event) => {
    if (event.type === "message") got.push(event.body[0]);
    toGuest(event);
  };
  await together();
  expect(a.share().blind).toBe(true);
  expect(b.share().blind).toBe(false);
  a.pen().draw(stroke("s", [1, 1]));
  a.add("a");
  await wait();
  expect(got).not.toContain(5);
  expect(b.ids()).toEqual(["ours", "a"]);
});

test("takes no pointer from outside any plan", async () => {
  await together();
  const send = (value: unknown) => {
    const body = new TextEncoder().encode(JSON.stringify(value));
    host.tell({ type: "message", body: new Uint8Array([4, ...body]) });
  };
  for (const at of [{ x: 1e300, y: 0 }, { x: 0, y: -2e6 }, { x: 0 }]) {
    send({ level: "hall", at });
    await wait();
    expect(a.share().friend).toEqual({ level: "hall", at: null });
  }
  send({ level: "x".repeat(1001), at: { x: 1, y: 1 } });
  await wait();
  expect(a.share().friend).toEqual({ level: null, at: { x: 1, y: 1 } });
  expect(a.share().status).toBe("connected");
});

test("takes no more drawings than a friend can make", async () => {
  await together();
  const send = (value: unknown) => {
    const body = new TextEncoder().encode(JSON.stringify(value));
    host.tell({ type: "message", body: new Uint8Array([5, ...body]) });
  };
  for (const bad of [
    {},
    { ...stroke("x", []) },
    { ...stroke("x", [1]) },
    { ...stroke("x", [1, 1e9]) },
    { id: "x", level: 3, points: [1, 1] },
    { id: "x".repeat(2000), level: null, points: [1, 1] },
    { id: "x", level: null, points: [1, "1"] },
    { gone: "x" },
    stroke("large", Array<number>(40_000).fill(1)),
  ]) {
    send(bad);
  }
  await wait();
  expect(seen(a)).toEqual([]);
  expect(a.share().status).toBe("connected");

  // All of them count, also those that are refused.
  for (let i = 0; i < 1000; i++) send(stroke(`s${i}`, [i, i]));
  await wait();
  expect(seen(a)).toHaveLength(200);
  expect(seen(a)[199].id).toBe("s590");
  await wait(11_000);
  send(stroke("later", [1, 1]));
  await wait();
  expect(seen(a)[199].id).toBe("later");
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
  b = await app(guest, sink("mine"), "cd34");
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
