import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type OnConnectEnd,
  type OnNodesChange,
  type Viewport,
} from "@xyflow/react";
import "@xyflow/react/dist/base.css";

import type { RecipeList } from "../ipc/types";
import { formatAmount } from "../lib/amount";
import * as q from "../lib/fraction";
import { useT } from "../lib/i18n";
import { picture } from "../lib/picture";
import {
  boxOf,
  extentOf,
  machineToPlan,
  machineToView,
  PANEL_BOX,
  SCALE,
  showFar,
  spreadOf,
  toPlan,
  toView,
} from "../lib/view";
import { LOOP } from "../lib/route";
import {
  canvasFinder,
  groupTotals,
  isBuilt,
  isMachine,
  progress,
  toBuild,
  toggleBuilt,
} from "../plan/build";
import { copyText, pasteText } from "../plan/clipboard";
import {
  changeNodes,
  colorOf,
  facts,
  newRates,
  set,
  withDefaults,
} from "../plan/machines";
import {
  addNode,
  addPort,
  connect,
  connectionPart,
  connectNewPort,
  disconnect,
  groupNodes,
  hasLimit,
  matchingPort,
  movePort,
  outpostsTo,
  partAt,
  patchOutpost,
  portCount,
  portOrder,
  portSide,
  removeNodes,
  removePort,
  specialKind,
  SPECIALS,
  type Recipes,
  type Side,
  type SpecialType,
} from "../plan/operations";
import {
  addWaypoint,
  alignWaypoint,
  dragNodes,
  removeWaypoint,
  settle,
  setWaypoint,
  snapped,
  waypointReach,
} from "../plan/layout";
import {
  count,
  findProblems,
  LEVELS,
  problemsInside,
  type Problem,
} from "../plan/problems";
import { tidy, type Box, type Sizes } from "../plan/tidy";
import type { NodeKind, Plan, PlanNode, Point, PortRef } from "../plan/types";
import { useDrawStore } from "../state/drawStore";
import { useFileStore } from "../state/fileStore";
import { useOptimiserStore } from "../state/optimiserStore";
import { MOVE, usePlanStore } from "../state/planStore";
import { pointAt, useShareStore, wipeDrawings } from "../state/shareStore";
import { factorySize, useSettingsStore } from "../state/settingsStore";
import { useSummaryStore } from "../state/summaryStore";
import AppMenu, { type ProblemButton } from "./AppMenu";
import Breadcrumb from "./Breadcrumb";
import BuildPanel, { type Spot } from "./BuildPanel";
import Chooser from "./Chooser";
import { describe as describeNode } from "./describe";
import { explain, TITLES } from "./explain";
import { labelSize } from "./labelSize";
import Drawings from "./Drawings";
import Floor from "./Floor";
import FriendPointer from "./FriendPointer";
import MachineNode, { type Machine } from "./MachineNode";
import NodeMenu, { type NodeMenuItem } from "./NodeMenu";
import NodeSettings from "./NodeSettings";
import PartEdge, { type PartEdgeType } from "./PartEdge";
import PortInfo, { type PortSpot } from "./PortInfo";
import type { Marked } from "./ProblemMark";
import ProblemPanel from "./ProblemPanel";
import type { PortData } from "./Ports";
import PortPanel, { type Panel } from "./PortPanel";
import { useEditKeys, type EditActions } from "./useEditKeys";
import { useNoNumbers } from "./useNoNumbers";
import { useStable } from "./useStable";
import Totals from "./Totals";
import WorldMap from "./WorldMap";
import styles from "./Canvas.module.css";

const nodeTypes = { machine: MachineNode, panel: PortPanel };
const edgeTypes = { part: PartEdge };

interface ChooserState {
  /** Relative to the canvas element. */
  at: Point;
  /** On the plan, where the node goes. */
  drop: Point;
  /** Set when a connection was dropped on the background. */
  from?: { ref: PortRef; end: Side; part: string };
}

/** A connection's label or waypoint handle under the pointer. */
interface Grip {
  id: string;
  /** `null` for the label of a connection without waypoints. */
  index: number | null;
  /** Where it is, and the ports of the connection, on the plan. */
  at: Point;
  source: Point;
  target: Point;
}

/** A port that is asked about, by its ids in React Flow. */
interface Asked {
  node: string;
  handle: string;
  spot: PortSpot;
  focus: boolean;
}

/** What a list leads to, to bring into view. */
interface Goal {
  /** The canvas it is on. */
  level: string | null;
  /** On the plan. */
  at: Point;
  /** The node, or connection, to mark. */
  id: string;
}

/** The middle of a machine, near enough, from its corner. */
const middleOf = ({ x, y }: Point) => ({ x: x + 48, y: y + 24 });

/** How close by a list shows what it leads to. */
const GOAL_ZOOM = { min: 0.75, max: 1 };

/** As `PartEdge` wrote it. */
function gripOf(target: Element): Grip | null {
  const element = target.closest<HTMLElement>("[data-connection]");
  if (!element) return null;
  const { connection, waypoint, spot } = element.dataset;
  const index = waypoint === undefined ? null : Number(waypoint);
  return { id: connection!, index, ...(JSON.parse(spot!) as object) } as Grip;
}

/** The longest pause within a double right click. */
const DOUBLE_CLICK_MS = 500;

/** Less than this is not a move, but what a place loses on the way to the canvas. */
const ROUNDING = 1e-6;

const near = (to: number, old: number) =>
  Math.abs(to - old) < ROUNDING ? old : to;

/** The view after everything moved `by` apart, seen from what stands still. */
const around = ({ x, y, zoom }: Viewport, by: number, still: Point) => ({
  x: still.x - (still.x - x) * by,
  y: still.y - (still.y - y) * by,
  zoom,
});

/** How wide a machine is, and how far the port panels stay from the contents. */
const MACHINE = 96;
const PANEL = { width: 28, gap: 120 };
const WAYPOINT_GAP = 60;

/*
 * React Flow knows a port by a node and a handle id such as `in:1`. The inner
 * faces of the opened outpost are on two nodes of their own: its panels.
 */
const panelId = (outpost: string, side: Side) => `${side}:${outpost}`;

const nodeId = (ref: PortRef, end: Side) =>
  ref.inside ? panelId(ref.node, portSide(ref, end)) : ref.node;

const handleId = (ref: PortRef, end: Side) =>
  `${portSide(ref, end)}:${ref.port}`;

const FIT = { maxZoom: 1 };

/** From how many connections on a canvas their dashes move only close by. */
const CROWDED = 100;

const isPane = (target: Element) =>
  target.classList.contains("react-flow__pane");

const isField = (target: EventTarget) => !!(target as Element).closest("input");

const nothing = () => {};

/** How the machines on a level are laid out, see `lib/view`. */
interface Layout {
  size: number;
  spread: number;
  /** How many ports a machine has can differ with other game data. */
  recipes: Recipes;
  /** Where the machines were that `spread` was taken for, or moved since. */
  known: ReadonlyMap<string, Point>;
}

/** The ports on one side of a node, from top to bottom. */
function portsOn(plan: Plan, recipes: Recipes, node: PlanNode, side: Side) {
  const end = side === "in" ? "to" : "from";
  const { kind } = node;
  const count = portCount(kind, recipes, side);
  // What is connected to ports that the recipe does not have, or no longer:
  // without a port the line would not show. All of them if the game data lack
  // the recipe, as after an import.
  const used = new Map(
    kind.type === "recipe"
      ? plan.connections
          .filter((c) => c[end].node === node.id && c[end].port >= count)
          .map((c) => [c[end].port, c.part])
      : [],
  );
  // Listed, not counted: a file can name any port number.
  const order = [
    ...portOrder(node, side, count),
    ...[...used.keys()].sort((a, b) => a - b),
  ];
  return { order, used };
}

/** The place that a machine takes. */
const boxIn = (plan: Plan, recipes: Recipes, node: PlanNode) =>
  boxOf(
    node.kind.type,
    portsOn(plan, recipes, node, "in").order.length,
    portsOn(plan, recipes, node, "out").order.length,
  );

export default function Canvas(props: RecipeList) {
  const plan = usePlanStore((s) => s.plan);
  const { nodes, connections } = plan;
  const result = usePlanStore((s) => s.result);
  const failure = usePlanStore((s) => s.failure);
  const conflict = useSettingsStore((s) => s.settings.highlightNonMatching);
  const negative = useSettingsStore((s) => s.settings.highlightInvalid);
  const problems = useMemo(
    () => findProblems(plan, result, { conflict, negative }),
    [plan, result, conflict, negative],
  );
  const [listing, setListing] = useState(false);
  const endGroup = usePlanStore((s) => s.endGroup);
  const building = usePlanStore((s) => s.building);
  const recipes = useMemo(
    () => new Map(props.recipes.map((r) => [r.name, r])),
    [props.recipes],
  );
  /** The opened outposts, from the top level down. */
  const [path, setPath] = useState<string[]>([]);
  const [imports, setImports] = useState(0);
  /** Another plan, of a friend or the own one again, starts like a new canvas. */
  const session = useShareStore((s) => s.session);
  const [{ views, of }, setViews] = useState(() => ({
    views: new Map<string | null, Viewport & Layout>(),
    of: session,
  }));
  /** Where the port panels were dragged to, from their own place. */
  const [offsets, setOffsets] = useState<Record<string, Point>>({});

  const titles: string[] = [];
  for (const [i, id] of path.entries()) {
    const node = nodes.find((n) => n.id === id);
    if (node?.kind.type !== "outpost") break;
    if (node.parent !== (path[i - 1] ?? null)) break;
    titles.push(node.kind.title);
  }
  // After a delete, undo or redo: up to a level that is still there.
  if (titles.length < path.length) setPath(path.slice(0, titles.length));

  const [goal, setGoal] = useState<Goal | null>(null);
  if (of !== session) {
    setViews({ views: new Map(), of: session });
    setPath([]);
    setGoal(null);
  }
  const go = (next: string[]) => {
    endGroup();
    setGoal(null);
    setPath(next);
  };
  const show = (spot: Spot) => {
    const at = (id: string) => nodes.find((n) => n.id === id)!;
    let next: Goal;
    if ("node" in spot) {
      const node = at(spot.node);
      next = { level: node.parent, at: middleOf(node), id: node.id };
    } else {
      const line = connections.find((c) => c.id === spot.connection)!;
      const level = canvasFinder(nodes)(line.from);
      // The ports of the opened outpost itself are beside its contents.
      const ends = [line.from, line.to].filter((end) => !end.inside);
      const spots = ends.map((end) => middleOf(at(end.node)));
      const between = (axis: "x" | "y") =>
        spots.reduce((sum, p) => sum + p[axis], 0) / (spots.length || 1);
      next = { level, at: { x: between("x"), y: between("y") }, id: line.id };
    }
    go(outpostsTo(nodes, next.level)!.map((n) => n.id));
    setGoal(next);
  };
  const visit = () => {
    const { friend } = useShareStore.getState();
    const way = friend && outpostsTo(nodes, friend.level);
    if (!way) return;
    go(way.map((n) => n.id));
    if (friend.at) setGoal({ level: friend.level, at: friend.at, id: "" });
  };
  const level = path[path.length - 1] ?? null;
  const tally = count(problems);
  // Without any number, that is one more.
  if (result === "unknown") {
    tally.all++;
    if (failure) tally.level = "error";
    else if (tally.level === "info") tally.level = "warning";
  }
  return (
    <div className={styles.whole}>
      {/* Each level starts fresh: no selection, popup or measured node stays. */}
      <ReactFlowProvider key={`${session}:${imports}:${level}`}>
        <Graph
          {...props}
          known={recipes}
          goal={goal}
          onGoalSeen={() => setGoal(null)}
          problems={problems}
          problemButton={
            tally.all || problems.length || listing
              ? {
                  ...tally,
                  open: listing,
                  onToggle: () => setListing(!listing),
                }
              : undefined
          }
          level={level}
          titles={titles}
          views={views}
          offsets={offsets}
          onOffset={(id, offset) =>
            setOffsets((old) => ({ ...old, [id]: offset }))
          }
          onEnter={(id) => go([...path, id])}
          onLeave={(depth) => go(path.slice(0, depth))}
          onVisit={visit}
          onReplaced={() => {
            wipeDrawings();
            views.clear();
            setImports((n) => n + 1);
            go([]);
          }}
        />
      </ReactFlowProvider>
      <div className={styles.side} data-below={level !== null || undefined}>
        {building && (
          <BuildPanel
            iconDir={props.iconDir}
            fluids={props.fluids}
            recipes={recipes}
            onShow={show}
          />
        )}
        {listing && !building && (
          <ProblemPanel
            iconDir={props.iconDir}
            recipes={recipes}
            problems={problems}
            onShow={show}
            onClose={() => setListing(false)}
          />
        )}
      </div>
    </div>
  );
}

function Graph({
  iconDir,
  recipes: list,
  known: recipes,
  machines,
  fluids: fluid,
  goal,
  onGoalSeen,
  problems,
  problemButton,
  level,
  titles,
  views,
  offsets,
  onOffset,
  onEnter,
  onLeave,
  onVisit,
  onReplaced,
}: RecipeList & {
  /** The recipes by name. */
  known: Recipes;
  goal: Goal | null;
  /** The mark of what a list led to can go. */
  onGoalSeen: () => void;
  /** Of the whole factory. */
  problems: Problem[];
  problemButton?: ProblemButton;
  /** The opened outpost, `null` for the top level. */
  level: string | null;
  titles: string[];
  /** The last pan and zoom of each level, and its layout then. */
  views: Map<string | null, Viewport & Layout>;
  offsets: Record<string, Point>;
  onOffset: (panel: string, offset: Point) => void;
  onEnter: (outpost: string) => void;
  /** With how many outposts deep to go to. */
  onLeave: (depth: number) => void;
  /** Go to where the friend is. */
  onVisit: () => void;
  onReplaced: () => void;
}) {
  const store = usePlanStore();
  const { plan, result, building, endGroup, undo, redo } = store;
  const drawing = useDrawStore((s) => s.drawing);
  /** While drawing, no key or button may change what is drawn on. */
  const update: typeof store.update = drawing ? nothing : store.update;
  /** Nothing can be selected or edited. */
  const locked = building || drawing;
  const {
    screenToFlowPosition,
    getIntersectingNodes,
    getViewport,
    setCenter,
    setViewport,
    fitView,
  } = useReactFlow();
  const known = useMemo(
    () => ({ recipes, machines: new Map(machines.map((m) => [m.name, m])) }),
    [recipes, machines],
  );
  const context = { ...known, multipliers: plan.multipliers };
  const fluids = useMemo(() => new Set(fluid), [fluid]);
  const defaults = useSettingsStore((s) => s.settings.machines);

  const root = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [sizes, setSizes] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const [chooser, setChooser] = useState<ChooserState | null>(null);
  const [menu, setMenu] = useState<
    ({ at: Point } & ({ node: string } | { grip: Grip })) | null
  >(null);
  const [asked, setAsked] = useState<Asked | null>(null);
  const closeChooser = useRef(() => setChooser(null)).current;
  const closeMenu = useRef(() => setMenu(null)).current;
  const appMenu = useFileStore((s) => s.menu);
  const save = useFileStore((s) => s.save);
  const exportPicture = useFileStore((s) => s.exportPicture);
  const settingsOpen = useSettingsStore((s) => s.open);
  const optimising = useOptimiserStore((s) => s.open);
  const drag = useSettingsStore((s) => s.settings.dragSensitivity);
  const machineGrid = useSettingsStore((s) => s.settings.machineGrid);
  const waypointGrid = useSettingsStore((s) => s.settings.waypointGrid);
  const mapped = useSettingsStore((s) => s.settings.worldMap) && level === null;
  /** The machine the mouse drags. */
  const lead = useRef<string | null>(null);
  /** That machine is gone, but the mouse is still down. */
  const aborted = useRef(false);
  useEffect(() => {
    usePlanStore.setState({ view: { level, selected } });
  }, [level, selected]);
  useEffect(() => pointAt({ level, at: null }), [level]);
  const t = useT();
  const here = plan.nodes.filter((n) => n.parent === level);
  const panelOpen = useSettingsStore((s) => s.settings.summary.open);
  /** The machines of the part that is looked for in the summary panel. */
  const sought = useSummaryStore(
    (s) => s.part && s.summary?.parts.find((p) => p.part === s.part)?.nodes,
  );

  const ids = here.map((n) => n.id);
  const present = new Set(ids);
  /** The lines on this level. */
  const shown = plan.connections.filter(({ from }) =>
    from.inside ? from.node === level : present.has(from.node),
  );

  const size = useSettingsStore((s) => factorySize(s.settings));
  const spreadNow = () =>
    spreadOf(
      here.map((n) => ({ at: n, box: boxIn(plan, recipes, n) })),
      shown.flatMap((c) => c.waypoints ?? []),
      size,
    );
  const isPanel = (id: string) =>
    level !== null &&
    (id === panelId(level, "in") || id === panelId(level, "out"));
  const places = here.map((n) => [n.id, n] as const);
  /** The layout with what was added or moved since, or while it was closed. */
  const grown = (last: Layout, closed = false): Layout => {
    const added = ids.filter((id) => !last.known.has(id)).length;
    const moves = here.flatMap(({ id, x, y }) => {
      const old = last.known.get(id);
      const by = { x: x - (old?.x ?? x), y: y - (old?.y ?? y) };
      return Math.hypot(by.x, by.y) > ROUNDING ? [by] : [];
    });
    const drawn = last.size === size && last.recipes === recipes;
    const same = !added && !moves.length && last.known.size === here.length;
    if (drawn && same) return last;
    // Tidied up by a friend, or that undone; what is dragged together moves as
    // one. For what is done here, see `rearrange`.
    const rearranged = moves.some(
      ({ x, y }) => closed || Math.hypot(x - moves[0].x, y - moves[0].y) > 1,
    );
    let { spread } = last;
    if (!drawn || rearranged) spread = spreadNow();
    // What is pasted can be closer together than the rest. Not for one that is
    // placed by hand, or for a move: the canvas must not shift under the mouse.
    else if (added > 1) {
      spread = Math.max(added < ids.length ? spread : 1, spreadNow());
    }
    return { size, spread, recipes, known: new Map(places) };
  };
  const [{ view, initial }] = useState(() => {
    const last = views.get(level);
    // With another size it no longer shows the same.
    if (last?.size !== size) {
      const known = new Map(places);
      return { initial: { size, spread: spreadNow(), recipes, known } };
    }
    // Machines can have come in while another level was open.
    const initial = grown(last, true);
    const middle = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    return {
      view: around(last, initial.spread / last.spread, middle),
      initial,
    };
  });
  const [layout, setLayout] = useState<Layout>(initial);
  /** What is dragged: a machine or panel, or `""` for a point on a line. */
  const [held, setHeld] = useState<string | null>(null);
  // A machine that is deleted meanwhile, by a friend, does not say it is let go.
  const dragging =
    held === "" || (held && (present.has(held) || isPanel(held)));
  if (held && !dragging) setHeld(null);
  // What is dragged has its place on the screen by the spread of its start.
  const next = dragging ? layout : grown(layout);
  if (next !== layout) setLayout(next);
  const { spread } = layout;
  /** For a change that can move machines, even one alone, without a drag. */
  const rearrange = (change: () => void) => {
    const old = new Map(places);
    change();
    const moved = usePlanStore.getState().plan.nodes.some((n) => {
      const { x, y } = old.get(n.id) ?? n;
      return x !== n.x || y !== n.y;
    });
    // As if it was drawn for another size: `grown` takes the spread again.
    if (moved) setLayout((last) => ({ ...last, size: 0 }));
  };
  const screenToPlan = (p: Point) => toPlan(screenToFlowPosition(p), spread);
  const spreadShown = useRef(spread);
  /** On the screen, where something was just pasted. */
  const pastedAt = useRef<Point | null>(null);
  // What is pasted stays under the mouse, or else the middle of the screen.
  useLayoutEffect(() => {
    const at = pastedAt.current;
    pastedAt.current = null;
    const by = layout.spread / spreadShown.current;
    if (by === 1) return;
    spreadShown.current = layout.spread;
    const { left, top, width, height } = root.current!.getBoundingClientRect();
    const still = at
      ? { x: at.x - left, y: at.y - top }
      : { x: width / 2, y: height / 2 };
    void setViewport(around(getViewport(), by, still));
  }, [layout, getViewport, setViewport]);
  useLayoutEffect(
    () => () => void views.set(level, { ...layout, ...getViewport() }),
    [views, level, getViewport, layout],
  );
  // Show a loaded factory wherever it was built. Not for an empty one: the
  // first machine placed would jump to the middle.
  const [fitOnOpen] = useState(
    () => !view && !goal && (level !== null || here.length > 0),
  );
  useEffect(() => {
    if (!goal) return;
    // As it is now: later changes of it keep the middle where it is.
    const { x, y } = toView(goal.at, spreadShown.current);
    const { min, max } = GOAL_ZOOM;
    const zoom = Math.min(max, Math.max(min, getViewport().zoom));
    void setCenter(x, y, { zoom });
  }, [goal, setCenter, getViewport]);

  /** A label or waypoint held with the left button. */
  const grab = useRef<{ grip: Grip; start: Point; moved: boolean } | null>(
    null,
  );
  /** Where the left button went down, `null` once the mouse has moved. */
  const still = useRef<Point | null>(null);
  /** The last right click on one, for a second to follow. */
  const clicked = useRef<{ grip: Grip; at: Point; time: number } | null>(null);

  /* Right button: a drag selects with a box, without movement it is a click. */
  const press = useRef<{
    start: Point;
    target: Element;
    time: number;
  } | null>(null);
  const rightButton = useRef(false);
  const [box, setBox] = useState<{ start: Point; end: Point } | null>(null);

  /** The mouse in client coordinates, `null` while it is off the canvas. */
  const pointer = useRef<Point | null>(null);
  /** What is under the mouse. */
  const over = useRef<Element | null>(null);

  const [renaming, setRenaming] = useState<string | null>(null);

  if (locked && (selected.size || chooser || renaming)) {
    setSelected(new Set());
    setChooser(null);
    setRenaming(null);
  }
  if (drawing && menu) setMenu(null);
  /** Before the click that may turn out to be the first of a double one. */
  const unchecked = useRef<ReturnType<typeof usePlanStore.getState> | null>(
    null,
  );

  const chosen = () =>
    new Set(here.filter((n) => selected.has(n.id)).map((n) => n.id));

  const isOutpost = (id: string) =>
    here.some((n) => n.id === id && n.kind.type === "outpost");

  const portRef = (node: string, handle: string): PortRef => {
    const port = Number(handle.split(":")[1]);
    return isPanel(node)
      ? { node: level!, port, inside: true }
      : { node, port };
  };

  const ends = (c: Connection | PartEdgeType) =>
    [
      portRef(c.source, c.sourceHandle!),
      portRef(c.target, c.targetHandle!),
    ] as const;

  /** The lines stand still while the canvas or a machine moves, to keep up. */
  const setBusy = (busy: boolean) =>
    root.current?.toggleAttribute("data-busy", busy);

  // For a drag that ends because its machine is gone: `onNodeDragStop` stays out.
  useLayoutEffect(() => {
    if (held !== null || lead.current === null) return;
    lead.current = null;
    aborted.current = true;
    root.current?.toggleAttribute("data-busy", false);
    endGroup();
    // After the `mouseup` that follows, where React Flow drops the others.
    const over = () => setTimeout(() => (aborted.current = false));
    for (const type of ["pointerup", "pointercancel"]) {
      window.addEventListener(type, over, { capture: true, once: true });
    }
  }, [held, endGroup]);

  const setFar = (zoom: number) =>
    root.current && showFar(root.current, zoom * size);
  useLayoutEffect(() => void setFar(getViewport().zoom));

  /** The plan with one canvas tidied up, whose largest label takes this. */
  const tidied = (
    plan: Plan,
    level: string | null,
    label: Sizes["label"],
  ): Plan => {
    // Not as measured: that differs a little each time, and so would the result.
    const box = (id: string): Box | null => {
      const count = (node: PlanNode, side: Side) =>
        portsOn(plan, recipes, node, side).order.length;
      const node = plan.nodes.find((n) => n.id === id);
      if (node) {
        const ports = { in: count(node, "in"), out: count(node, "out") };
        return extentOf(boxIn(plan, recipes, node), ports, size);
      }
      const opened = plan.nodes.find((n) => n.id === level);
      if (!opened) return null;
      // Its inputs give parts here, so lines go out of them.
      const ports =
        id === panelId(opened.id, "in")
          ? { in: 0, out: count(opened, "in") }
          : { in: count(opened, "out"), out: 0 };
      return extentOf(PANEL_BOX, ports, size);
    };
    const grids = { machines: machineGrid, waypoints: waypointGrid };
    return tidy(plan, recipes, level, grids, { box, label, loop: LOOP * size });
  };

  /**
   * Adds copied machines, the top left one at `corner`, and selects them. With the
   * largest label of its lines, what is in an outpost is tidied up too.
   */
  const put = (text: string, corner: Point, label?: Sizes["label"]) => {
    // The plan of now: reading the clipboard from the menu can take a while.
    const now = usePlanStore.getState().plan;
    const newId = () => crypto.randomUUID();
    const pasted = pasteText(now, text, corner, newId, level);
    if (!pasted) return false;
    const settled = settle(pasted.plan, pasted.ids, machineGrid);
    update(() =>
      label
        ? pasted.ids.reduce((p, id) => tidied(p, id, label), settled)
        : settled,
    );
    setSelected(new Set(pasted.ids));
    return true;
  };

  const editing: EditActions = {
    undo: drawing
      ? () => useDrawStore.getState().undo(level)
      : () => rearrange(undo),
    redo: drawing ? nothing : () => rearrange(redo),
    selectAll: () => !locked && setSelected(new Set(here.map((n) => n.id))),
    copy: () => copyText(plan, chosen()),
    remove: () => update((p) => removeNodes(p, recipes, chosen())),
    save: () => void save(),
    leave: () => {
      if (drawing) useDrawStore.setState({ drawing: false });
      else if (titles.length) onLeave(titles.length - 1);
    },
    paste: (text) => {
      if (locked) return;
      const bounds = root.current!.getBoundingClientRect();
      const mouse = pointer.current ?? {
        x: bounds.left + bounds.width / 2,
        y: bounds.top + bounds.height / 2,
      };
      const at = screenToPlan(mouse);
      // The mouse ends up in the middle of the first machine, as when placing.
      pastedAt.current = mouse;
      if (!put(text, { x: at.x - 48, y: at.y - 22 })) pastedAt.current = null;
    },
  };
  useEditKeys(editing);

  const placing = useOptimiserStore((s) => s.placing);
  useEffect(() => {
    if (!placing) return;
    useOptimiserStore.setState({ placing: null });
    // Under all that is here, and into view.
    const corner = here.length
      ? {
          x: Math.min(...here.map((n) => n.x)),
          y: Math.max(...here.map((n) => n.y)) + 300,
        }
      : { x: 0, y: 0 };
    // As its labels will be: they do not show yet.
    const { numbers } = useSettingsStore.getState().settings;
    const texts = Object.values(placing.flows).map((amount) =>
      amount === null ? "?" : formatAmount(amount, numbers.connection),
    );
    const largest = labelSize(root.current!, texts, t("perMinute.short"));
    const { x: width, y: height } = toPlan(largest, 1);
    put(placing.text, corner, { width, height });
    const { x, y } = toView({ x: corner.x + 55, y: corner.y + 75 }, spread);
    void setCenter(x, y, { zoom: getViewport().zoom });
  });

  const onTidy = () => {
    const labels = [
      ...root.current!.querySelectorAll<HTMLElement>("[data-connection]"),
    ].map((e) => toPlan({ x: e.offsetWidth, y: e.offsetHeight }, 1));
    const label = {
      width: Math.max(0, ...labels.map((l) => l.x)),
      height: Math.max(0, ...labels.map((l) => l.y)),
    };
    rearrange(() => update((p) => tidied(p, level, label)));
    if (level !== null) {
      for (const side of ["in", "out"] as const) {
        onOffset(panelId(level, side), { x: 0, y: 0 });
      }
    }
    // Once the machines are where they go.
    requestAnimationFrame(() => void fitView(FIT));
  };

  const local = ({ x, y }: Point): Point => {
    const bounds = root.current!.getBoundingClientRect();
    return { x: x - bounds.left, y: y - bounds.top };
  };

  const openChooser = (client: Point, from?: ChooserState["from"]) =>
    setChooser({
      at: local(client),
      drop: screenToPlan(client),
      from,
    });

  const nodeOf = (target: Element) =>
    target.closest(".react-flow__node")?.getAttribute("data-id");

  /** Right click or double click on whatever is under the pointer. */
  const activate = (target: Element, client: Point) => {
    const node = nodeOf(target);
    if (node) {
      if (!isPanel(node)) setMenu({ at: local(client), node });
    } else if (isPane(target)) openChooser(client);
  };

  /** The port that a dragged one takes the place of, see `usePortSort`. */
  const sorting = () =>
    root
      .current!.querySelector("[data-sorting]")
      ?.getAttribute("data-sorting") ?? null;

  /** Where a dropped connection makes a new port, on either face. */
  const newPortAt = (target: Element | null) => {
    const plus = target?.closest("[data-add-port]");
    if (plus && level) {
      const side = plus.getAttribute("data-add-port") as Side;
      return { side, outpost: { node: level, inside: true as const } };
    }
    const node = target && nodeOf(target);
    if (!node || !isOutpost(node) || target.closest(".react-flow__handle")) {
      return null;
    }
    return { side: null, outpost: { node } };
  };

  const addAt = ({ id, index, at, target }: Grip) => {
    const snap = (p: Point) => snapped(p, waypointGrid);
    const step = waypointGrid.on ? waypointGrid.x : undefined;
    update((p) => addWaypoint(p, id, index, { at, target }, snap, step));
  };

  /** Check off a machine, outpost or line in build mode. */
  const check = (target: Element) => {
    const line =
      gripOf(target)?.id ??
      target.closest(".react-flow__edge")?.getAttribute("data-id");
    const node = nodeOf(target);
    if (line) update((p) => toggleBuilt(p, "connection", line));
    else if (node && !isPanel(node)) {
      update((p) => toggleBuilt(p, "node", node));
    }
  };

  const rightClick = (target: Element, client: Point) => {
    if (building) {
      const node = nodeOf(target);
      if (node && !isPanel(node)) setMenu({ at: local(client), node });
      return;
    }
    const grip = gripOf(target);
    const handle = target.closest(".react-flow__handle");
    const node = handle && nodeOf(handle)!;
    if (grip) {
      setMenu({ at: local(client), grip });
    } else if (node && (isPanel(node) || isOutpost(node))) {
      const id = handle.getAttribute("data-handleid")!;
      const { node: outpost, port } = portRef(node, id);
      const side = id.startsWith("in") ? "in" : "out";
      update((p) => removePort(p, recipes, outpost, side, port));
    } else activate(target, client);
  };

  /*
   * A double right click removes. Caught around everything, because the menu of
   * the first click may be where the second one lands.
   */
  const onSecondRightClick = (e: PointerEvent) => {
    const last = clicked.current;
    clicked.current = null;
    if (e.button !== 2 || !last) return;
    const near = Math.max(drag, 4);
    if (e.timeStamp - last.time > DOUBLE_CLICK_MS) return;
    if (Math.hypot(e.clientX - last.at.x, e.clientY - last.at.y) > near) return;
    e.stopPropagation();
    rightButton.current = true;
    setMenu(null);
    const { id, index } = last.grip;
    update((p) =>
      index === null
        ? disconnect(p, recipes, id)
        : removeWaypoint(p, id, index),
    );
  };

  const isAsked = (port: Element) =>
    asked?.node === nodeOf(port) &&
    asked?.handle === port.getAttribute("data-handleid");

  const ask = (port: Element, focus: boolean) => {
    if (isAsked(port)) return setAsked(null);
    const { left, right, top, bottom } = port.getBoundingClientRect();
    const { x, y } = local({ x: left, y: (top + bottom) / 2 });
    setAsked({
      node: nodeOf(port)!,
      handle: port.getAttribute("data-handleid")!,
      spot: {
        left: x,
        right: x + right - left,
        y,
        before: port.getAttribute("data-handlepos") === "left",
      },
      focus,
    });
  };

  // A press on the port itself is left to the click that follows.
  const onAskedDismiss = (e: Event) => {
    const port =
      e instanceof MouseEvent &&
      e.button === 0 &&
      (e.target as Element).closest(".react-flow__handle");
    if (!port || !isAsked(port)) setAsked(null);
  };

  const onClick = (e: MouseEvent) => {
    const target = e.target as Element;
    const port = target.closest(".react-flow__handle");
    if (!still.current) return;
    const node = nodeOf(target);
    // The second one opens an outpost, see `onDoubleClick`.
    const opens = !port && !!node && isOutpost(node) && e.detail > 1;
    if (!opens) unchecked.current = null;
    if (port) ask(port, false);
    else if (building && !opens) {
      const before = usePlanStore.getState();
      check(target);
      if (usePlanStore.getState().plan !== before.plan) {
        unchecked.current = before;
      }
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    rightButton.current = false;
    const port = e.target as Element;
    if (building && port.matches(".react-flow__node, [data-connection]")) {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      e.stopPropagation();
      return check(port);
    }
    if (!port.matches(".react-flow__handle")) return;
    const by = !building && e.altKey && { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (by) {
      e.preventDefault();
      e.stopPropagation();
      const [side, own] = port.getAttribute("data-handleid")!.split(":");
      const { node } = portRef(nodeOf(port)!, `${side}:${own}`);
      const owner = plan.nodes.find((n) => n.id === node)!;
      const order = ports(owner, side as Side).map((p) => p.port);
      const onto = order[order.indexOf(Number(own)) + by];
      if (onto === undefined) return;
      const move = [side as Side, Number(own), onto] as const;
      update((p) => movePort(p, recipes, node, ...move));
      // Its element may have been taken out and put back.
      requestAnimationFrame(() => (port as HTMLElement).focus());
      return;
    }
    if (e.key !== "Enter" && e.key !== " ") return;
    // React Flow would select the machine.
    e.preventDefault();
    e.stopPropagation();
    ask(port, true);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    rightButton.current = e.button === 2;
    if (e.button === 0) still.current = { x: e.clientX, y: e.clientY };
    if (goal) onGoalSeen();
    const target = e.target as Element;
    const grip = gripOf(target);
    if (e.button === 0 && grip && !building) {
      const start = { x: e.clientX, y: e.clientY };
      grab.current = { grip, start, moved: false };
    }
    if (e.button !== 2 || isField(target)) return;
    press.current = {
      start: { x: e.clientX, y: e.clientY },
      target,
      time: e.timeStamp,
    };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const dragGrip = (e: PointerEvent<HTMLDivElement>) => {
    const held = grab.current;
    // The button may have been let go off the canvas, before the drag began.
    if (!held || !(e.buttons & 1)) return;
    const { grip, start } = held;
    const end = { x: e.clientX, y: e.clientY };
    if (!held.moved) {
      if (Math.hypot(end.x - start.x, end.y - start.y) <= drag) return;
      held.moved = true;
      setHeld("");
      // Only now, or a click would end up on the canvas instead.
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    const from = screenToPlan(start);
    const to = screenToPlan(end);
    const point = snapped(
      { x: grip.at.x + to.x - from.x, y: grip.at.y + to.y - from.y },
      waypointGrid,
    );
    update((p) => setWaypoint(p, grip.id, grip.index ?? 0, point), MOVE);
  };

  const release = () => {
    if (grab.current?.moved) {
      endGroup();
      setHeld(null);
    }
    grab.current = null;
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    pointer.current = { x: e.clientX, y: e.clientY };
    pointAt({ level, at: screenToPlan(pointer.current) });
    over.current = e.target as Element;
    dragGrip(e);
    const from = still.current;
    if (
      from &&
      e.buttons & 1 &&
      Math.hypot(e.clientX - from.x, e.clientY - from.y) > drag
    ) {
      still.current = null;
      setAsked(null);
    }
    const start = press.current?.start;
    if (!start || building) return;
    const end = { x: e.clientX, y: e.clientY };
    if (box || Math.hypot(end.x - start.x, end.y - start.y) > drag) {
      setBox({ start, end });
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (e.button === 0) release();
    const pressed = press.current;
    if (!pressed || e.button !== 2) return;
    press.current = null;
    if (!box) {
      const grip = gripOf(pressed.target);
      if (grip && !building) {
        clicked.current = { grip, at: pressed.start, time: pressed.time };
      }
      return rightClick(pressed.target, pressed.start);
    }

    setBox(null);
    const a = screenToFlowPosition(box.start);
    const b = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const inside = getIntersectingNodes({
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      width: Math.abs(a.x - b.x),
      height: Math.abs(a.y - b.y),
    });
    const ids = inside.map((n) => n.id);
    setSelected(new Set(ids.filter((id) => !isPanel(id))));
  };

  /*
   * The right button is handled on release, because macOS sends `contextmenu`
   * on press. What is left here: Ctrl+click and the menu key.
   */
  const onContextMenu = (e: MouseEvent) => {
    if (rightButton.current || isField(e.target)) return;
    rightClick(e.target as Element, { x: e.clientX, y: e.clientY });
  };

  const onDoubleClick = (e: MouseEvent) => {
    if (isField(e.target)) return;
    const target = e.target as Element;
    const node = nodeOf(target);
    if (building) {
      if (!node || !isOutpost(node)) return;
      // The first click was not meant to check it off.
      if (unchecked.current?.shared) undo();
      else if (unchecked.current) {
        const { plan, past, future } = unchecked.current;
        usePlanStore.setState({ plan, past, future, group: null });
      }
      return onEnter(node);
    }
    const grip = gripOf(target);
    if (grip) return addAt(grip);
    if (node && isOutpost(node)) onEnter(node);
    else activate(target, { x: e.clientX, y: e.clientY });
  };

  const noNumbers = useNoNumbers();
  const text = (problem: Problem) => explain(problem, plan, recipes, t);
  const troubles = new Map<string, Problem[]>();
  /** Per connection. */
  const reasons = new Map<string, string>();
  /** The connections that no longer fit a recipe, which nothing goes through. */
  const misfits = new Set<string>();
  for (const problem of problems) {
    if (problem.kind === "wrongPart") {
      problem.connections.forEach((id) => misfits.add(id));
    }
    for (const id of problem.nodes) {
      troubles.set(id, [...(troubles.get(id) ?? []), problem]);
    }
    if (!problem.connections.length) continue;
    const reason = text(problem);
    for (const id of problem.connections) {
      if (!reasons.has(id)) reasons.set(id, reason);
    }
  }
  /** Why the value of a node is missing or wrong, if it is. */
  const reasonOf = (id: string) => {
    const own = troubles
      .get(id)
      ?.find((p) => LEVELS[p.kind] !== "info" && p.kind !== "invalidLimit");
    return noNumbers ?? (own && text(own));
  };
  /** Why the total of a port is missing or wrong, or what an open one assumes. */
  const portReason = (
    ref: PortRef,
    side: Side,
    amount: string | null | undefined,
    connected: boolean,
  ) => {
    if (amount === undefined || amount === "0") return;
    if (amount === null || amount.startsWith("-")) {
      const at = (end: PortRef, as: Side) =>
        end.node === ref.node &&
        end.port === ref.port &&
        portSide(end, as) === side;
      const line = plan.connections.find(
        (c) => reasons.has(c.id) && (at(c.from, "out") || at(c.to, "in")),
      );
      const reason =
        noNumbers ?? (line && reasons.get(line.id)) ?? reasonOf(ref.node);
      if (reason || !isOutpost(ref.node)) return reason;
      return amount === null ? t("portUnused") : undefined;
    }
    if (connected) return;
    return t(portSide(ref, side) === "in" ? "assumedIn" : "assumedOut");
  };
  const inside = problemsInside(plan.nodes, problems);
  const markOf = (node: PlanNode): Marked | undefined => {
    const own = troubles.get(node.id) ?? [];
    const within = inside.get(node.id) ?? [];
    if (building || !(own.length + within.length)) return;
    const texts = own.map((p) => ({ title: t(TITLES[p.kind]), help: text(p) }));
    if (within.length) {
      texts.push({
        title: `${t("problemsInside")}: ${within.length}`,
        help: t("problemsInsideHelp"),
      });
    }
    return {
      level: count([...own, ...within]).level,
      texts,
      inside: within.length || undefined,
    };
  };

  /** The marks of what is set on a node, and of how its limit is met. */
  const marks = (node: PlanNode) => {
    const { capacity, autoRound, ppm, clockable } = facts(node, context);
    const color = colorOf(capacity?.color);
    const calculated = result === "unknown" ? undefined : result?.clocks;
    const clock = q.parse(
      autoRound
        ? calculated?.[node.id]
        : (node.clock ?? (clockable ? "100" : undefined)),
    );
    const limit = q.parse(node.limit);
    const value = result === "unknown" ? null : result?.values[node.id];
    let met;
    if (limit && value != null) {
      // A negative value does not parse, and so is never the limit.
      let made = q.parse(value);
      // Under auto round a limit of machines counts them at 100% clock speed.
      if (made && autoRound && !ppm && clock) {
        made = q.mul(made, q.div(clock, q.fraction(100n)));
      }
      met = !!made && q.same(made, limit);
    }
    return {
      reached: met === true,
      mismatch: !!troubles.get(node.id)?.some((p) => p.kind === "conflict"),
      autoRound,
      capacity: color ? { color, name: capacity!.name } : undefined,
      clock: clock ? formatAmount(q.text(clock)) : undefined,
      counted: !ppm && hasLimit(node.kind),
      shards: node.shards,
    };
  };

  const describe = (node: PlanNode) => describeNode(node, recipes, t);

  /** `null` is shown as "?", `undefined` not at all. */
  const amount = (of: "values" | "flows" | "ports" | "stored", key: string) =>
    result === "unknown" ? null : result?.[of][key];
  /** A calculated port without a number does not need a connection. */
  const optional = (key: string) =>
    !!result && result !== "unknown" && !(key in result.ports);

  // Those machines, and the outposts they are in.
  const highlighted = new Set<string>();
  if (goal) highlighted.add(goal.id);
  if (panelOpen && sought) {
    const parents = new Map(plan.nodes.map((n) => [n.id, n.parent]));
    for (let id of sought) {
      while (!highlighted.has(id)) {
        highlighted.add(id);
        id = parents.get(id) ?? id;
      }
    }
  }

  const ports = (node: PlanNode, side: Side) => {
    const end = side === "in" ? "to" : "from";
    const { order, used } = portsOn(plan, recipes, node, side);
    // The totals are of all copies, but what shows inside is one copy.
    const copy =
      node.id === level && node.kind.type === "outpost" && node.kind.blueprint;
    return order.map((port) => {
      const ref = { node: node.id, port };
      const key = `${node.id}:${side}:${port}`;
      const connected =
        optional(key) ||
        plan.connections.some(
          ({ id, [end]: c }) =>
            c.node === node.id &&
            c.port === port &&
            !c.inside &&
            // What the port needs shows beside it, unless there is no port.
            (used.has(port) || !misfits.has(id)),
        );
      const total = copy ? undefined : amount("ports", key);
      return {
        port,
        part: partAt(plan, recipes, ref, side) ?? used.get(port) ?? "",
        connected,
        amount: total,
        reason: portReason(ref, side, total, connected),
      };
    });
  };

  const tallies = building ? progress(plan) : null;
  const builtOf = (node: PlanNode) => {
    if (!tallies) return;
    if (isMachine(node)) return { built: node.built ? 1 : 0, all: 1 };
    const { machines, lines } = tallies.get(node.id)!;
    return {
      built: machines.built + lines.built,
      all: machines.all + lines.all,
    };
  };
  const summed = useSummaryStore((s) =>
    building ? s.summary?.nodes : undefined,
  );
  const buildOf = (node: PlanNode) =>
    // Without a calculation the limits are all there is.
    building && result && (node.kind.type !== "outpost" || node.kind.blueprint)
      ? toBuild(
          node,
          context,
          fluids,
          amount("values", node.id),
          summed?.[node.id],
          {
            in: ports(node, "in"),
            out: ports(node, "out"),
          },
        )
      : undefined;
  const spoken = (node: PlanNode) => {
    const { name } = describe(node);
    const built = builtOf(node);
    return built
      ? `${name}: ${t(isBuilt(built) ? "built" : "notBuilt")}`
      : name;
  };

  const nodes: (Machine | Panel)[] = here.map((node) => ({
    id: node.id,
    type: "machine",
    position: machineToView(node, boxIn(plan, recipes, node), size, spread),
    selected: selected.has(node.id),
    measured: sizes[node.id],
    ariaLabel: spoken(node),
    data: {
      iconDir,
      ...describe(node),
      outpost: !isMachine(node),
      built: builtOf(node),
      build: buildOf(node),
      in: ports(node, "in"),
      out: ports(node, "out"),
      limit: hasLimit(node.kind) ? node.limit : null,
      // An outpost that is no blueprint is always built once.
      value:
        node.kind.type === "outpost" && !node.kind.blueprint
          ? undefined
          : amount("values", node.id),
      stored:
        node.kind.type === "storage"
          ? (amount("stored", node.id) ?? null)
          : undefined,
      reason: reasonOf(node.id),
      problem: markOf(node),
      highlighted: highlighted.has(node.id),
      title: node.kind.type === "outpost" ? node.kind.title : node.title,
      ...marks(node),
      onLimit: (limit) =>
        update(
          (p) =>
            changeNodes(p, new Set([node.id]), (n) =>
              set(n, { ...known, multipliers: p.multipliers }, { limit }),
            ),
          `limit:${node.id}`,
        ),
      renaming: renaming === node.id,
      onRenamed: () => setRenaming(null),
    },
  }));

  const opened = plan.nodes.find((n) => n.id === level);
  // The panels stay put while only waypoints change: taken anew with a machine.
  const spots = here.map((n) => `${n.x},${n.y}`).join(" ");
  const measure = () => ({ spots, ...waypointReach(plan, level) });
  const [reach, setReach] = useState(measure);
  if (reach.spots !== spots) setReach(measure());
  /** Beside the contents, wherever those are. */
  const panelPlace = (side: Side): Point => {
    const xs = here.length ? here.map((n) => n.x) : [0];
    const y = here.length ? Math.min(...here.map((n) => n.y)) : 0;
    // The labels between them grow too, also where the places do not.
    const by = size / spread;
    const x =
      side === "in"
        ? Math.min(
            Math.min(...xs) - PANEL.gap * by,
            reach.left - WAYPOINT_GAP * by,
          ) -
          PANEL.width * by
        : Math.max(
            Math.max(...xs) + MACHINE + PANEL.gap * by,
            reach.right + WAYPOINT_GAP * by,
          );
    return { x, y };
  };
  if (opened) {
    for (const side of ["in", "out"] as const) {
      const id = panelId(opened.id, side);
      const { x, y } = panelPlace(side);
      const offset = offsets[id] ?? { x: 0, y: 0 };
      nodes.push({
        id,
        type: "panel",
        position: machineToView(
          { x: x + offset.x, y: y + offset.y },
          PANEL_BOX,
          size,
          spread,
        ),
        measured: sizes[id],
        ariaLabel: t(side === "in" ? "inputs" : "outputs"),
        selectable: false,
        deletable: false,
        focusable: false,
        data: {
          iconDir,
          side,
          ports: ports(opened, side),
          onAdd: () => update((p) => addPort(p, opened.id, side)),
        },
      });
    }
  }

  const edges: PartEdgeType[] = shown.map((c) => ({
    id: c.id,
    type: "part",
    source: nodeId(c.from, "out"),
    sourceHandle: handleId(c.from, "out"),
    target: nodeId(c.to, "in"),
    targetHandle: handleId(c.to, "in"),
    selectable: false,
    focusable: false,
    data: {
      iconDir,
      part: c.part,
      amount: amount("flows", c.id),
      reason: noNumbers ?? reasons.get(c.id),
      waypoints: (c.waypoints ?? []).map((p) => toView(p, spread)),
      spread,
      selected: selected.has(c.from.node) || selected.has(c.to.node),
      highlighted: goal?.id === c.id,
      misfit: misfits.has(c.id),
      built: building ? !!c.built : undefined,
      fluid: fluids.has(c.part),
      crowded: shown.length > CROWDED,
    },
  }));

  const totals =
    building && result && result !== "unknown"
      ? groupTotals(plan, result.flows).filter((g) => g.level === level)
      : [];

  /** The arrow keys step as far on the plan as React Flow does on the screen. */
  const stepped = (id: string, to: Point): Point => {
    const old = here.find((n) => n.id === id);
    if (lead.current !== null || !old) return to;
    return {
      x: old.x + (to.x - old.x) * SCALE * spread,
      y: old.y + (to.y - old.y) * SCALE * spread,
    };
  };

  const onNodesChange: OnNodesChange<Machine | Panel> = (changes) => {
    const removed = new Set<string>();
    const moved: { id: string; position: Point }[] = [];
    let dropped = false;
    for (const change of changes) {
      if (change.type === "position") {
        // These stay where they were when the drag ended.
        if (aborted.current) continue;
        const { id, dragging } = change;
        const node = here.find((n) => n.id === id);
        const box = node ? boxIn(plan, recipes, node) : PANEL_BOX;
        const position =
          change.position && machineToPlan(change.position, box, size, spread);
        if (position && isPanel(id)) {
          const { x, y } = panelPlace(id.startsWith("in:") ? "in" : "out");
          onOffset(id, { x: position.x - x, y: position.y - y });
        } else if (position && node) {
          // With the grid on, the smallest step sideways would snap that way.
          const to = {
            x: near(position.x, node.x),
            y: near(position.y, node.y),
          };
          moved.push({ id, position: stepped(id, to) });
        }
        dropped ||= !dragging;
      } else if (change.type === "select") {
        if (locked) continue;
        setSelected((old) => {
          const next = new Set(old);
          if (change.selected) next.add(change.id);
          else next.delete(change.id);
          return next;
        });
      } else if (change.type === "dimensions" && change.dimensions) {
        const size = change.dimensions;
        setSizes((old) => ({ ...old, [change.id]: size }));
      } else if (change.type === "remove") {
        removed.add(change.id);
      }
    }
    if (moved.length) {
      update((p) => dragNodes(p, moved, machineGrid, lead.current), MOVE);
    }
    // A drag, or one press of an arrow key, is over.
    if (dropped) endGroup();
    if (removed.size) update((p) => removeNodes(p, recipes, removed));
  };

  const onConnectEnd: OnConnectEnd = (event, state) => {
    const target = event.target as Element;
    const handle = state.fromHandle;
    if (state.isValid || !handle || !("clientX" in event)) return;
    const end: Side = handle.type === "source" ? "out" : "in";
    const ref = portRef(handle.nodeId, handle.id!);
    const onto = sorting();
    if (onto !== null) {
      const [side, port] = handle.id!.split(":");
      const to = Number(onto.split(":")[1]);
      const by = [side as Side, Number(port), to] as const;
      if (onto) update((p) => movePort(p, recipes, ref.node, ...by));
      return;
    }
    const spot = newPortAt(target);
    if (spot) {
      // Inside, inputs only give parts and outputs only take them.
      if (spot.side && spot.side !== end) return;
      const id = crypto.randomUUID();
      update((p) => connectNewPort(p, recipes, id, ref, end, spot.outpost));
    } else if (isPane(target)) {
      const part = partAt(plan, recipes, ref, end) ?? "";
      const from = { ref, end, part };
      openChooser({ x: event.clientX, y: event.clientY }, from);
    }
  };

  /** The port a new node of this kind would use for the dropped connection. */
  const newPort = (kind: NodeKind) => {
    const from = chooser?.from;
    if (!from) return 0;
    const side = from.end === "out" ? "in" : "out";
    return matchingPort(kind, recipes, from.part, side);
  };

  const place = (kind: NodeKind) => {
    const { drop, from } = chooser!;
    const id = crypto.randomUUID();
    const port = newPort(kind);
    const box = boxOf(
      kind.type,
      portCount(kind, recipes, "in"),
      portCount(kind, recipes, "out"),
    );
    // Under the pointer: the side that gets connected, else the middle.
    const beside = from ? (from.end === "out" ? 0 : 1) : 0.5;
    const at = toView(drop, spread);
    const corner = {
      x: at.x - beside * MACHINE * SCALE * size,
      y: at.y - (22 * SCALE + box.lift) * size,
    };
    const { x, y } = machineToPlan(corner, box, size, spread);
    update((p) => {
      const put = addNode(p, id, kind, x, y, level);
      const now = { ...known, multipliers: p.multipliers };
      const filled = changeNodes(put, new Set([id]), (n) =>
        withDefaults(n, now, defaults),
      );
      const added = settle(filled, [id], machineGrid);
      if (!from) return added;
      const { ref, end } = from;
      const link = crypto.randomUUID();
      if (kind.type === "outpost") {
        return connectNewPort(added, recipes, link, ref, end, { node: id });
      }
      const next = { node: id, port };
      const [a, b] = end === "out" ? [ref, next] : [next, ref];
      return connect(added, recipes, link, a, b);
    });
    setChooser(null);
  };

  const menuItems = (id: string): NodeMenuItem[] => {
    const kind = here.find((n) => n.id === id)?.kind;
    const inSelection = selected.has(id);
    const items: NodeMenuItem[] = [];
    if (building) {
      const node = here.find((n) => n.id === id)!;
      const { all, ...done } = builtOf(node)!;
      if (!isMachine(node))
        items.push({ label: "edit.open", run: () => onEnter(id) });
      if (all) {
        items.push({
          label: done.built === all ? "markNotBuilt" : "markBuilt",
          run: () => update((p) => toggleBuilt(p, "node", id)),
        });
      }
      return items;
    }
    if (kind?.type === "outpost") {
      const { blueprint } = kind;
      items.push(
        { label: "edit.open", run: () => onEnter(id) },
        { label: "rename", run: () => setRenaming(id) },
        {
          label: blueprint ? "toOutpost" : "toBlueprint",
          help: "blueprint.help",
          run: () =>
            update((p) => patchOutpost(p, id, { blueprint: !blueprint })),
        },
      );
    }
    if (inSelection) {
      items.push({
        label: "groupIntoOutpost",
        run: () => {
          const outpost = crypto.randomUUID();
          update((p) => {
            const newId = () => crypto.randomUUID();
            const grouped = groupNodes(p, chosen(), outpost, newId);
            return settle(grouped, [outpost], machineGrid);
          });
          setSelected(new Set([outpost]));
        },
      });
    }
    items.push({
      label: "edit.delete",
      danger: true,
      run: () =>
        update((p) =>
          removeNodes(p, recipes, inSelection ? chosen() : new Set([id])),
        ),
    });
    return items;
  };

  const connectionItems = (grip: Grip): NodeMenuItem[] => {
    const { id, index, source, target } = grip;
    const items: NodeMenuItem[] = [
      { label: "waypoint.add", run: () => addAt(grip) },
    ];
    if (index !== null) {
      items.push({
        label: "waypoint.lineUp",
        run: () => update((p) => alignWaypoint(p, id, index, source, target)),
      });
    }
    items.push({
      label: "deleteConnection",
      danger: true,
      run: () => update((p) => disconnect(p, recipes, id)),
    });
    return items;
  };

  const opening =
    menu && "node" in menu && here.find((n) => n.id === menu.node);
  // A friend can delete the machine while its menu is open.
  if (menu && "node" in menu && !opening) setMenu(null);

  /** What goes through the port that is asked about. */
  const answer = () => {
    const ref = portRef(asked!.node, asked!.handle);
    const side: Side = asked!.handle.startsWith("in") ? "in" : "out";
    const owner = plan.nodes.find((n) => n.id === ref.node);
    const beside = owner ? ports(owner, side) : [];
    const port = beside.find((p) => p.port === ref.port);
    if (!owner || !port) return null;

    /** `null` as soon as one is not known. */
    const sum = (amounts: (string | null | undefined)[]) => {
      if (amounts.length === 1) return amounts[0];
      const known = amounts.map(q.parse).filter((n) => n !== null);
      return known.length < amounts.length ? null : q.text(known.reduce(q.add));
    };
    const count = portCount(owner.kind, recipes, side);
    const linksOf = ({ port }: PortData) => {
      const isIt = (end: PortRef, as: Side) =>
        end.node === ref.node &&
        end.port === port &&
        !!end.inside === !!ref.inside &&
        portSide(end, as) === side;
      return plan.connections.filter(
        (c) =>
          (isIt(c.from, "out") || isIt(c.to, "in")) &&
          // As in `ports`.
          (port >= count || !misfits.has(c.id)),
      );
    };
    const through = (p: PortData) => {
      const links = linksOf(p);
      // Inside a blueprint: of one copy, as its lines.
      return p.amount === undefined && links.length
        ? sum(links.map((c) => amount("flows", c.id)))
        : p.amount;
    };
    // An outpost can take in or put out one part through several ports.
    const alike =
      owner.kind.type === "outpost" && port.part
        ? beside.filter((p) => p.part === port.part)
        : [];
    const connected = linksOf(port).length > 0;
    const total = through(port);
    return {
      side,
      part: port.part,
      amount: total,
      reason: portReason(ref, side, total, connected),
      connected,
      total: alike.length > 1 ? sum(alike.map(through)) : undefined,
    };
  };
  const answered = asked && answer();

  const boxStart = box && local(box.start);
  const boxEnd = box && local(box.end);

  return (
    <div
      ref={root}
      className={styles.root}
      data-building={building || undefined}
      onPointerDownCapture={onSecondRightClick}
      onContextMenu={(e) => !isField(e.target) && e.preventDefault()}
    >
      <div
        className={styles.canvas}
        onPointerDownCapture={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={() => {
          pointer.current = null;
          pointAt({ level, at: null });
        }}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          release();
          press.current = null;
          setBox(null);
        }}
        onClick={onClick}
        onKeyDownCapture={onKeyDown}
        onContextMenu={onContextMenu}
        onDoubleClick={onDoubleClick}
      >
        <ReactFlow
          nodes={useStable(nodes)}
          edges={useStable(edges)}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onNodeDragStart={(_, node) => {
            lead.current = node.id;
            setHeld(node.id);
            setBusy(true);
          }}
          onNodeDragStop={() => {
            lead.current = null;
            setHeld(null);
            setBusy(false);
          }}
          onConnect={(c) =>
            update((p) => connect(p, recipes, crypto.randomUUID(), ...ends(c)))
          }
          onConnectEnd={onConnectEnd}
          isValidConnection={(c) =>
            // Not to a port that is only near: React Flow would pick that one.
            sorting() === null &&
            !newPortAt(over.current) &&
            connectionPart(plan, recipes, ...ends(c)) !== null
          }
          connectOnClick={false}
          nodesDraggable={!locked}
          // Lines only take clicks when there is something to call.
          onEdgeClick={building ? nothing : undefined}
          ariaLabelConfig={
            building ? { "node.a11yDescription.default": t("buildKeys") } : {}
          }
          nodeDragThreshold={drag}
          paneDragThreshold={drag}
          connectionDragThreshold={drag}
          panOnDrag={[0]}
          panActivationKeyCode={null}
          selectionKeyCode={null}
          zoomOnDoubleClick={false}
          // Automatic raising would draw a selected node's lines over their labels.
          zIndexMode="manual"
          deleteKeyCode={
            locked || chooser || menu || appMenu || settingsOpen || optimising
              ? null
              : ["Delete", "Backspace"]
          }
          defaultViewport={view}
          fitView={fitOnOpen}
          fitViewOptions={FIT}
          // On the top level far enough to see all of the map, also with it
          // off: outposts stay as far apart, and so does a view from afar.
          minZoom={(level === null ? 0.03 : 0.05) / spread}
          maxZoom={2}
          onMove={(_, { zoom }) => setFar(zoom)}
          onMoveStart={() => {
            setBusy(true);
            setAsked(null);
          }}
          onMoveEnd={() => setBusy(false)}
        >
          <Floor spread={spread} />
          {mapped && <WorldMap iconDir={iconDir} spread={spread} />}
          {totals.length > 0 && (
            <Totals
              totals={totals}
              nodes={nodes}
              edges={edges}
              iconDir={iconDir}
            />
          )}
          <Drawings level={level} spread={spread} />
          <FriendPointer level={level} spread={spread} />
        </ReactFlow>
      </div>
      {!here.length && !chooser && (
        <p className={styles.hint} data-mapped={mapped || undefined}>
          {t("emptyCanvas")}
        </p>
      )}
      {level && <Breadcrumb level={level} titles={titles} onOpen={onLeave} />}
      <AppMenu
        editing={editing}
        hasSelection={chosen().size > 0}
        hasNodes={here.length > 0 && !locked}
        onVisit={onVisit}
        onTidy={onTidy}
        onReplaced={onReplaced}
        onPicture={
          here.length
            ? () =>
                void exportPicture(() =>
                  picture(
                    root.current!.querySelector<HTMLElement>(".react-flow")!,
                    getViewport().zoom,
                    size,
                    spread,
                  ),
                )
            : undefined
        }
        problems={building ? undefined : problemButton}
      />
      {boxStart && boxEnd && (
        <div
          className={styles.box}
          style={{
            left: Math.min(boxStart.x, boxEnd.x),
            top: Math.min(boxStart.y, boxEnd.y),
            width: Math.abs(boxStart.x - boxEnd.x),
            height: Math.abs(boxStart.y - boxEnd.y),
          }}
        />
      )}
      {chooser && (
        <Chooser
          at={chooser.at}
          iconDir={iconDir}
          recipes={list
            .filter(
              (r) =>
                !chooser.from ||
                newPort({ type: "recipe", recipe: r.name }) >= 0,
            )
            .map((r) => newRates(r, context, defaults))}
          specials={(Object.keys(SPECIALS) as SpecialType[]).filter(
            (type) => newPort(specialKind(type)) >= 0,
          )}
          onRecipe={(r) => place({ type: "recipe", recipe: r.name })}
          onSpecial={(type) => place(specialKind(type))}
          onClose={closeChooser}
        />
      )}
      {answered && (
        <PortInfo
          key={`${asked.node}:${asked.handle}`}
          iconDir={iconDir}
          spot={asked.spot}
          focus={asked.focus}
          {...answered}
          onClose={onAskedDismiss}
        />
      )}
      {menu &&
        ("grip" in menu ? (
          <NodeMenu
            at={menu.at}
            label="number.line"
            items={connectionItems(menu.grip)}
            onClose={closeMenu}
          />
        ) : (
          opening && (
            <NodeMenu
              at={menu.at}
              title={describe(opening).name}
              items={menuItems(menu.node)}
              onClose={closeMenu}
            >
              {!building && (
                <NodeSettings
                  node={opening}
                  ids={
                    selected.has(menu.node) ? chosen() : new Set([menu.node])
                  }
                  context={known}
                  iconDir={iconDir}
                  {...describe(opening)}
                  in={ports(opening, "in")}
                  out={ports(opening, "out")}
                />
              )}
            </NodeMenu>
          )
        ))}
    </div>
  );
}
