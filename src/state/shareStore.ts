/**
 * Building one factory with a friend: the host's plan is shared over a line
 * that the backend keeps, and the guest gets it in place of its own until it
 * leaves. See `plan/shared` for how changes come together.
 */

import { create } from "zustand";
import * as Y from "yjs";

import type { Invite } from "../ipc/types";
import {
  shareJoin,
  shareNext,
  shareSend,
  shareStart,
  shareStop,
  toIpcError,
} from "../ipc/commands";
import { logErr } from "../lib/log";
import { readPlan, SharedPlan } from "../plan/shared";
import type { Plan, Point } from "../plan/types";
import {
  extend,
  isPlace,
  isText,
  readStroke,
  useDrawStore,
  type Stroke,
} from "./drawStore";
import { useFileStore } from "./fileStore";
import { usePlanStore, type PlanState } from "./planStore";
import { useRecipeStore } from "./recipeStore";

/** Where the mouse of the friend is. */
interface Friend {
  /** The outpost that is open there, `null` for the top level. */
  level: string | null;
  /** On the plan; `null` while the mouse is off the canvas. */
  at: Point | null;
}

/** Each is the end of a text key `SHARE_…`, as is `reason`. */
type ShareStatus =
  "off" | "starting" | "waiting" | "joining" | "connected" | "reconnecting";

interface ShareState {
  status: ShareStatus;
  /** For the friend, while hosting. */
  invite: Invite | null;
  /** Why it ended or could not begin, or what happened. */
  reason: string | null;
  friend: Friend | null;
  /** The app of the friend is older, and does not show what is drawn. */
  blind: boolean;
  /** What a guest had when it ended, to keep a copy of. */
  copy: Plan | null;
  /** Goes up when the plan makes way for another one. */
  session: number;
  /** The panel shows. */
  open: boolean;
  show: (open: boolean) => void;
  start: () => Promise<void>;
  join: (code: string) => Promise<void>;
  /** End it, or call off what is not there yet. */
  stop: () => void;
}

/** How long changes and mouse moves are gathered before they are sent. */
const GATHER_MS = 50;
/** After the end, for what is still on its way: closing drops it. */
const LINGER_MS = 1000;

/** The first byte of a message. */
const HELLO = 0;
/** What one side has, and the answer to that: what it lacks. */
const STATE = 1;
const ANSWER = 2;
const UPDATE = 3;
const POINTER = 4;
/**
 * A piece of a stroke, which strokes are gone, or from the host that the guest's
 * go too. Apps of before leave this out,
 * so a side that knows it says so in its `HELLO`.
 */
const DRAW = 5;

/** Of one `DRAW`: more than a whole stroke takes. */
const MAX_DRAW = 64 * 1024;
/**
 * How many of those count in a while: all strokes at once after a connection,
 * and then as fast as they are gathered. The rest is no drawing of ours.
 */
const MAX_DRAWS = 600;
const DRAWS_MS = 10_000;

interface Live {
  host: boolean;
  shared: SharedPlan;
  /** The friend is there and has the same game data. */
  ready: boolean;
  /** What a guest had open before, once the plan of the host is there. */
  own: Pick<PlanState, "plan" | "past" | "future"> | null;
  outbox: { kind: number; body: Uint8Array }[];
  sending: boolean;
  pointer: Friend;
  /** Of each own stroke, how much of it the friend has. */
  drawn: Map<string, number>;
  /** How many `DRAW` came in since then. */
  heard: { since: number; count: number };
  /** The host has another factory, which the guest has to hear. */
  wiping: boolean;
  /** What a guest had drawn on its own plan. */
  strokes: Stroke[];
  detach: () => void;
}

/** What goes on now. Whatever waited compares it, to see if it still counts. */
let live: Live | null = null;

export const useShareStore = create<ShareState>((set) => ({
  status: "off",
  invite: null,
  reason: null,
  friend: null,
  blind: false,
  copy: null,
  session: 0,
  open: false,
  show: (open) => set({ open }),
  start: () => begin(true, shareStart),
  join: (code) => begin(false, () => shareJoin(code).then(() => null)),
  stop: () => {
    if (live) finish(live, null);
  },
}));
const set = useShareStore.setState;

const encode = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));
const decode = (body: Uint8Array): unknown =>
  JSON.parse(new TextDecoder().decode(body));

/** The same on both sides if the numbers will be too. */
const gameData = () => useRecipeStore.getState().list?.fingerprint;

/** Whether the own plan is on disk, before anything takes its place. */
async function keepOwn() {
  const file = useFileStore.getState;
  while (usePlanStore.getState().plan !== file().saved) {
    const { plan } = usePlanStore.getState();
    await file().save();
    if (file().saved !== plan) return false;
  }
  return true;
}

function post(at: Live, kind: number, body: Uint8Array) {
  const last = at.outbox[at.outbox.length - 1];
  if (last?.kind === kind && kind === UPDATE) {
    last.body = Y.mergeUpdates([last.body, body]);
  } else if (last?.kind === kind && kind === POINTER) last.body = body;
  else at.outbox.push({ kind, body });
  void sendAll(at);
}

/** One by one: the order counts, and more than fits waits here, put together. */
async function sendAll(at: Live) {
  if (at.sending) return;
  at.sending = true;
  try {
    for (let next; (next = at.outbox.shift());) {
      const message = new Uint8Array(next.body.length + 1);
      message[0] = next.kind;
      message.set(next.body, 1);
      await shareSend(message);
    }
  } catch (e) {
    const { kind, message } = toIpcError(e);
    logErr("share_send", message);
    finish(at, kind === "tooLarge" ? kind : "failed");
  }
  at.sending = false;
}

/** What the user changed goes in before anything else does. */
const flush = ({ shared }: Live) => shared.write(usePlanStore.getState().plan);

/** Bring what the friend has of the own strokes up to date. */
function sendStrokes(at: Live) {
  if (!at.ready || useShareStore.getState().blind) return;
  if (at.wiping) {
    // shortcut: lost if the line breaks right now, and then the guest's drawings
    // come back until it clears them; needs an answer from the guest to do better.
    post(at, DRAW, encode({ wipe: true }));
    at.wiping = false;
  }
  const { own } = useDrawStore.getState();
  const kept = new Set(own.map((s) => s.id));
  const gone = [...at.drawn.keys()].filter((id) => !kept.has(id));
  for (const id of gone) at.drawn.delete(id);
  if (gone.length) post(at, DRAW, encode({ gone }));
  for (const stroke of own) {
    const { length } = stroke.points;
    const from = at.drawn.get(stroke.id) ?? 0;
    if (from === length) continue;
    const points = stroke.points.slice(from);
    post(at, DRAW, encode({ ...stroke, points }));
    at.drawn.set(stroke.id, length);
  }
}

function receiveStrokes(at: Live, body: Uint8Array) {
  const now = Date.now();
  if (now - at.heard.since > DRAWS_MS) at.heard = { since: now, count: 0 };
  if (++at.heard.count > MAX_DRAWS || body.length > MAX_DRAW) return;
  const sent = decode(body) as Partial<
    Stroke & { gone: unknown; wipe: unknown }
  >;
  const { gone, wipe } = sent;
  // Before it is inside, what a guest drew is about its own plan.
  if (wipe === true && at.own) useDrawStore.setState({ own: [] });
  const stroke = readStroke(sent);
  useDrawStore.setState(({ friend }) => {
    if (stroke) return { friend: extend(friend, stroke) };
    if (!Array.isArray(gone)) return {};
    return { friend: friend.filter((s) => !gone.includes(s.id)) };
  });
}

/** Let the plan store work with the document, until `detach`. */
function attach(at: Live) {
  const { shared } = at;
  const { history, doc } = shared;
  const travel = (go: () => void) => {
    flush(at);
    go();
    usePlanStore.setState({ plan: shared.read(), group: null });
  };
  const publish = () =>
    usePlanStore.setState({
      shared: {
        guest: !at.host,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
        step: () => {
          flush(at);
          history.stopCapturing();
        },
        undo: () => travel(() => history.undo()),
        redo: () => travel(() => history.redo()),
      },
    });
  history.on("stack-item-added", publish);
  history.on("stack-item-popped", publish);
  history.on("stack-cleared", publish);
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== at && at.ready) post(at, UPDATE, update);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = usePlanStore.subscribe(({ plan }, old) => {
    if (plan === old.plan) return;
    timer ??= setTimeout(() => {
      timer = undefined;
      flush(at);
    }, GATHER_MS);
  });
  let pen: ReturnType<typeof setTimeout> | undefined;
  const drawSoon = () => {
    pen ??= setTimeout(() => {
      pen = undefined;
      // On a slow line the rest of a stroke goes over as one piece.
      if (at.outbox.length) drawSoon();
      else sendStrokes(at);
    }, GATHER_MS);
  };
  const undraw = useDrawStore.subscribe(
    ({ own }, old) => own !== old.own && drawSoon(),
  );
  at.detach = () => {
    unsubscribe();
    undraw();
    clearTimeout(timer);
    clearTimeout(pen);
  };
  publish();
}

/** `reason` is `null` when the user ended it. */
function finish(at: Live, reason: string | null) {
  if (live !== at) return;
  live = null;
  const { own } = at;
  const { plan, shared } = usePlanStore.getState();
  if (shared) {
    if (!reason) flush(at);
    at.detach();
    const { past, future, ...kept } = own ?? { past: [], future: [] };
    usePlanStore.setState({ shared: null, group: null, past, future, ...kept });
  }
  useDrawStore.setState({ friend: [], ...(own && { own: at.strokes }) });
  set(({ session, open }) => ({
    status: "off",
    invite: null,
    friend: null,
    reason: reason ?? (own && "youLeft"),
    copy: own && plan.nodes.length ? plan : null,
    session: own ? session + 1 : session,
    open: open || !!reason,
  }));
  setTimeout(() => {
    if (live) return;
    shareStop().catch((e: unknown) =>
      logErr("share_stop", toIpcError(e).message),
    );
  }, LINGER_MS);
}

/** The first plan of the host is there: it takes the place of the own one. */
async function enter(at: Live) {
  // Refuse it now if it is no plan.
  const plan = at.shared.read();
  const kept = await keepOwn();
  if (live !== at) return;
  if (!kept) return finish(at, "notSaved");
  const { plan: old, past, future } = usePlanStore.getState();
  at.own = { plan: old, past, future };
  at.strokes = useDrawStore.getState().own;
  useDrawStore.setState({ own: [] });
  attach(at);
  usePlanStore.setState({ plan, group: null });
  set(({ session }) => ({ status: "connected", session: session + 1 }));
}

async function receive(at: Live, message: Uint8Array) {
  const body = message.subarray(1);
  const { shared } = at;
  const inside = at.host || !!at.own;
  if (message[0] === HELLO) {
    const { data, draws } = decode(body) as Record<string, unknown>;
    if (data !== gameData()) return finish(at, "gameData");
    at.ready = true;
    set({ blind: draws !== true });
    if (inside) {
      flush(at);
      set({ status: "connected" });
    }
    post(at, STATE, Y.encodeStateVector(shared.doc));
    post(at, POINTER, encode(at.pointer));
    if (inside) sendStrokes(at);
    return;
  }
  if (!at.ready) return;
  switch (message[0]) {
    case STATE:
      if (inside) flush(at);
      post(at, ANSWER, Y.encodeStateAsUpdate(shared.doc, body));
      break;
    case ANSWER:
    case UPDATE:
      if (inside) flush(at);
      Y.applyUpdate(shared.doc, body, at);
      if (inside) usePlanStore.setState({ plan: shared.read() });
      else if (message[0] === ANSWER) await enter(at);
      break;
    case DRAW:
      receiveStrokes(at, body);
      break;
    case POINTER: {
      const { level, at: spot } = decode(body) as Partial<Friend>;
      const known = isPlace(spot?.x) && isPlace(spot?.y);
      set({
        friend: {
          level: isText(level) ? level : null,
          at: known ? { x: spot!.x, y: spot!.y } : null,
        },
      });
    }
  }
}

async function run(at: Live) {
  try {
    while (live === at) {
      const event = await shareNext();
      if (live !== at) return;
      switch (event.type) {
        case "message":
          await receive(at, event.body);
          break;
        case "connected":
          at.ready = false;
          at.outbox = [];
          // Both send all of theirs again.
          at.drawn.clear();
          at.heard = { since: Date.now(), count: 0 };
          useDrawStore.setState({ friend: [] });
          set({ reason: null });
          post(at, HELLO, encode({ data: gameData(), draws: true }));
          break;
        case "lost":
          at.ready = false;
          set({
            friend: null,
            status: at.host || at.own ? "reconnecting" : "joining",
          });
          break;
        case "left":
          at.ready = false;
          set({ friend: null, status: "waiting", reason: "friendLeft" });
          useDrawStore.setState({ friend: [] });
          break;
        case "ended":
          finish(at, event.reason);
      }
    }
  } catch (e) {
    // What came in is no message of ours, or no factory.
    logErr("share", toIpcError(e).message);
    finish(at, "failed");
  }
}

async function begin(host: boolean, connect: () => Promise<Invite | null>) {
  if (live) return;
  // The friend compares them once, when the two connect.
  if (useRecipeStore.getState().changing) {
    set({ reason: "loading" });
    return;
  }
  const { view, plan } = usePlanStore.getState();
  const at: Live = {
    host,
    shared: new SharedPlan(host ? plan : undefined),
    ready: false,
    own: null,
    outbox: [],
    sending: false,
    pointer: { level: view.level, at: null },
    drawn: new Map(),
    heard: { since: 0, count: 0 },
    wiping: false,
    strokes: [],
    detach: () => undefined,
  };
  live = at;
  set({
    status: host ? "starting" : "joining",
    reason: null,
    copy: null,
    friend: null,
  });
  try {
    if (!(await keepOwn())) return finish(at, "notSaved");
    if (live !== at) return;
    const invite = await connect();
    if (live !== at) {
      // Called off while the backend was still busy with it.
      if (!live) await shareStop();
      return;
    }
    if (host) {
      flush(at);
      const { nodes, connections } = usePlanStore.getState().plan;
      const read = readPlan(at.shared.doc);
      const whole =
        read.nodes.length === nodes.length &&
        read.connections.length === connections.length;
      if (!whole) return finish(at, "unsuitable");
      attach(at);
      set({ status: "waiting", invite });
    }
  } catch (e) {
    const { kind, message } = toIpcError(e);
    logErr("share", message);
    return finish(at, kind === "unknown" ? "failed" : kind);
  }
  await run(at);
}

let moving: ReturnType<typeof setTimeout> | undefined;

/** The mouse is here now, for the friend to see. */
export function pointAt(pointer: Friend) {
  if (!live) return;
  live.pointer = pointer;
  moving ??= setTimeout(() => {
    moving = undefined;
    if (live?.ready) post(live, POINTER, encode(live.pointer));
  }, GATHER_MS);
}

/** Another factory took the place of this one, which the drawings were about. */
export function wipeDrawings() {
  if (live?.host) live.wiping = true;
  useDrawStore.setState({ own: [], friend: [] });
  if (live?.host) sendStrokes(live);
}

/** Whose colour is whose; alone one is the host. */
export function usePlayers() {
  const guest = usePlanStore((s) => !!s.shared?.guest);
  return guest
    ? ({ me: "guest", friend: "host" } as const)
    : ({ me: "host", friend: "guest" } as const);
}
