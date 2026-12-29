/**
 * Tidies up one canvas. The layered way of Sugiyama: machines go in columns, so
 * that lines run to the right, and each column gets the order with the fewest
 * crossings. A line that passes a column takes a place in it, like a machine.
 *
 * Only what is there and how it is connected counts, not where it is now. So a
 * second time changes nothing.
 */

import type { Grid } from "../ipc/types";
import { onGrid, snapped } from "./layout";
import {
  portCount,
  portOrder,
  portSide,
  withOrder,
  type Recipes,
  type Side,
} from "./operations";
import type { Plan, PlanConnection, PlanNode, Point, PortRef } from "./types";

/** What a machine, or a panel of the opened outpost, takes up on the plan. */
export interface Box {
  /** From its place in the plan, or for a panel from the highest machine. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** How far below its top the ports are where lines come in, and go out. */
  ports: Record<Side, number[]>;
}

/** How large things are drawn: that depends on the settings. */
export interface Sizes {
  /** `null` for what is not measured yet; a panel is `in:` or `out:` its id. */
  box: (id: string) => Box | null;
  /** The largest label of a line. */
  label: { width: number; height: number };
  /** How far below a machine a line back to itself goes. */
  loop: number;
}

const UNMEASURED = { left: 0, top: 0, width: 96, height: 54 };

/** Between columns, beside the labels of the lines. */
const COLUMN_GAP = 90;
const MACHINE_GAP = 40;
/** Between a line and what is above or below it. */
const LANE_GAP = 14;
/** How far from the machines a line turns. */
const TURN = 24;
const GROUP_GAP = 80;

/** How often to go through the columns; more hardly gives a better result. */
const ORDER_PASSES = 24;
const PLACE_PASSES = 40;
/** How far a machine, or a line beside it, may move to make a line straight. */
const NEAR = { machine: 30, lane: 90 };

/** What takes up room in a column. */
interface Item {
  /** Left out for a panel of the opened outpost, and where a line passes. */
  node?: PlanNode;
  panel?: Side;
  column: number;
  /** Its place in the column. */
  index: number;
  box: Box;
  /** Of the top of its box. */
  y: number;
  /** What it needs below that, for a line back to itself. */
  below: number;
  /** The port numbers from top to bottom. */
  ports: Record<Side, number[]>;
  /** Those may be put in another order. */
  free: boolean;
  links: Record<Side, Link[]>;
}

/** A line, or the part of it from one column to the next. */
interface Link {
  from: Item;
  to: Item;
  out: number;
  in: number;
  line: PlanConnection;
}

/** A whole line, with its places in the columns between. */
interface Route extends Link {
  lanes: Item[];
}

const SIDES = ["in", "out"] as const;
const NO_PORTS = { in: [], out: [] };

const item = (some: Pick<Item, "box"> & Partial<Item>): Item => ({
  column: 0,
  index: 0,
  y: 0,
  below: 0,
  ports: { in: [0], out: [0] },
  free: false,
  links: { in: [], out: [] },
  ...some,
});

const isLane = ({ node, panel }: Item) => !node && !panel;
const bottom = ({ y, box, below }: Item) => y + box.height + below;
const middle = ({ y, box }: Item) => y + box.height / 2;

function join(link: Link) {
  link.from.links.out.push(link);
  link.to.links.in.push(link);
}

/** The other end of a link that is on this side of an item. */
const other = (link: Link, side: Side) => (side === "in" ? link.from : link.to);

/** How far down in its item a port is: from 0 to 1, and on the plan. */
const share = ({ ports }: Item, side: Side, port: number) =>
  (ports[side].indexOf(port) + 0.5) / ports[side].length;

const portY = ({ box, ports }: Item, side: Side, port: number) =>
  box.ports[side][ports[side].indexOf(port)];

/** Sort by a number; what has none stays where it is. */
function sortSome<T>(list: T[], key: (each: T) => number | null) {
  const keyed = list.map((each) => ({ each, by: key(each) }));
  const sorted = keyed
    .filter((k): k is { each: T; by: number } => k.by !== null)
    .sort((a, b) => a.by - b.by);
  let next = 0;
  keyed.forEach((k, i) => {
    list[i] = k.by === null ? k.each : sorted[next++].each;
  });
}

/** Rounding can leave this much. */
const isLevel = (a: number, b: number) => Math.abs(a - b) <= 0.5;

const mean = (all: number[]) =>
  all.length ? all.reduce((a, b) => a + b, 0) / all.length : null;

/** Where the other end of a link is in the order of its column. */
const rank = (link: Link, side: Side) =>
  side === "in"
    ? link.from.index + share(link.from, "out", link.out)
    : link.to.index + share(link.to, "in", link.in);

/** The items of this canvas, and all lines between them. */
function read(
  plan: Plan,
  recipes: Recipes,
  level: string | null,
  sizes: Sizes,
) {
  const items = new Map<string, Item>();
  for (const node of plan.nodes) {
    const order = (side: Side) => [
      ...portOrder(node, side, portCount(node.kind, recipes, side)),
    ];
    if (node.id === level) {
      for (const panel of SIDES) {
        const id = `${panel}:${level}`;
        const box = sizes.box(id) ?? { ...UNMEASURED, ports: NO_PORTS };
        // Its input ports give parts here, so lines go out of them.
        const ports = {
          in: panel === "in" ? [] : order("out"),
          out: panel === "in" ? order("in") : [],
        };
        items.set(id, item({ panel, box, ports }));
      }
    }
    if (node.parent !== level) continue;
    const box = sizes.box(node.id) ?? { ...UNMEASURED, ports: NO_PORTS };
    const ports = { in: order("in"), out: order("out") };
    items.set(node.id, item({ node, box, ports }));
  }

  const find = (ref: PortRef, end: Side) => {
    const found = items.get(
      ref.inside ? `${portSide(ref, end)}:${ref.node}` : ref.node,
    );
    const ports = found?.ports[end];
    // Of a recipe that the game data lacks, only what is connected is known.
    if (ports && !ports.includes(ref.port)) {
      ports.push(ref.port);
      ports.sort((a, b) => a - b);
    }
    return found;
  };
  const lines = new Set<PlanConnection>();
  for (const line of plan.connections) {
    const [from, to] = [find(line.from, "out"), find(line.to, "in")];
    if (!from || !to) continue;
    lines.add(line);
    if (from === to) from.below = sizes.loop;
    else join({ from, to, out: line.from.port, in: line.to.port, line });
  }

  for (const each of items.values()) {
    const { node, box, ports, links } = each;
    /*
     * Not those of others: of an outpost they are also inside it, and of a
     * priority splitter they differ. Nor of a recipe that the game data lacks.
     */
    each.free =
      node?.kind.type === "recipe" &&
      recipes.has(node.kind.recipe) &&
      SIDES.every(
        (side) => ports[side].length === portCount(node.kind, recipes, side),
      );
    for (const side of SIDES) {
      // From the normal order; one that makes no difference stays as it is.
      const used = new Set(links[side].map((l) => l[side]));
      if (each.free && used.size > 1) ports[side].sort((a, b) => a - b);
    }
    const spread = (side: Side) => {
      const count = ports[side].length;
      return box.ports[side].length === count
        ? box.ports[side]
        : ports[side].map((_, i) => (box.height * (i + 0.5)) / count);
    };
    each.box = { ...box, ports: { in: spread("in"), out: spread("out") } };
  }
  return { items: [...items.values()], lines };
}

/** What hangs together, the panels of the opened outpost with it. */
function split(items: Item[]): Item[][] {
  const seen = new Set<Item>();
  const groups: Item[][] = [];
  const panels = items.filter((i) => i.panel);
  for (const first of [...panels, ...items]) {
    if (seen.has(first)) continue;
    const group = new Set(first.panel ? panels : [first]);
    // A set also visits what is added on the way.
    for (const each of group) {
      seen.add(each);
      for (const side of SIDES) {
        for (const link of each.links[side]) group.add(other(link, side));
      }
    }
    groups.push([...group]);
  }
  return groups;
}

/**
 * Take out the links that close a circle, and return them; what is left runs
 * from the front of `items` to the back, which is put in that order.
 */
function breakCircles(items: Item[]): Link[] {
  const roots = [...items].sort(
    (a, b) => Number(a.links.in.length > 0) - Number(b.links.in.length > 0),
  );
  const state = new Map<Item, "open" | "done">();
  const back: Link[] = [];
  const done: Item[] = [];
  for (const root of roots) {
    if (state.has(root)) continue;
    const path = [{ at: root, next: 0 }];
    state.set(root, "open");
    while (path.length) {
      const top = path[path.length - 1];
      const link = top.at.links.out[top.next++];
      if (!link) {
        state.set(top.at, "done");
        done.push(top.at);
        path.pop();
      } else if (!state.has(link.to)) {
        state.set(link.to, "open");
        path.push({ at: link.to, next: 0 });
      } else if (state.get(link.to) === "open") back.push(link);
    }
  }
  const gone = new Set(back);
  for (const each of items) {
    for (const side of SIDES) {
      each.links[side] = each.links[side].filter((l) => !gone.has(l));
    }
  }
  items.splice(0, items.length, ...done.reverse());
  return back;
}

/** As far to the left as the lines allow, but close to what most lines go to. */
function assignColumns(items: Item[]) {
  const first = items.some((i) => i.panel) ? 1 : 0;
  for (const each of items) {
    const before = each.links.in.map((l) => l.from.column + 1);
    each.column = each.panel === "in" ? 0 : Math.max(first, ...before);
  }
  const last = items.find((i) => i.panel === "out");
  if (last) {
    const others = items.filter((i) => i !== last);
    last.column = Math.max(...others.map((i) => i.column)) + 1;
  }
  for (const each of [...items].reverse()) {
    const { links, panel } = each;
    if (panel || links.out.length <= links.in.length) continue;
    each.column = Math.min(...links.out.map((l) => l.to.column)) - 1;
  }
}

/** Give every line a place in the columns that it passes. */
function addLanes(items: Item[], height: number): Route[] {
  const routes: Route[] = [];
  const ports = { in: [height / 2], out: [height / 2] };
  const box = { left: 0, top: 0, width: 0, height, ports };
  for (const from of [...items]) {
    from.links.out = from.links.out.map((link) => {
      const { to, line } = link;
      const lanes = Array.from(
        { length: to.column - from.column - 1 },
        (_, i) => item({ column: from.column + i + 1, box }),
      );
      routes.push({ ...link, lanes });
      if (!lanes.length) return link;
      items.push(...lanes);
      const all = [from, ...lanes, to];
      const parts = all.slice(1).map((next, i): Link => ({
        from: all[i],
        to: next,
        out: i ? 0 : link.out,
        in: next === to ? link.in : 0,
        line,
      }));
      parts.slice(1).forEach((p) => p.from.links.out.push(p));
      parts.slice(0, -1).forEach((p) => p.to.links.in.push(p));
      to.links.in[to.links.in.indexOf(link)] = parts[parts.length - 1];
      return parts[0];
    });
  }
  return routes;
}

const number = (column: Item[]) =>
  column.forEach((each, i) => (each.index = i));

/** Between these columns, given the order in both. */
function crossingsAfter(column: Item[]): number {
  const ends = column
    .flatMap((each) => each.links.out)
    .map((l) => ({ a: rank(l, "in"), b: rank(l, "out") }))
    .sort((p, q) => p.a - q.a || p.b - q.b);
  /** The far ends so far, from top to bottom. */
  const seen: number[] = [];
  let crossings = 0;
  for (const { b } of ends) {
    let [low, high] = [0, seen.length];
    while (low < high) {
      const half = (low + high) >> 1;
      if (seen[half] <= b) low = half + 1;
      else high = half;
    }
    crossings += seen.length - low;
    seen.splice(low, 0, b);
  }
  return crossings;
}

/** Swap neighbours as long as that takes crossings away. */
function swapNeighbours(column: Item[]) {
  const crossings = (above: Item, below: Item) => {
    let count = 0;
    for (const side of SIDES) {
      const ends = below.links[side].map((l) => rank(l, side));
      for (const link of above.links[side]) {
        const end = rank(link, side);
        for (const e of ends) if (end > e) count++;
      }
    }
    return count;
  };
  for (let better = true; better;) {
    better = false;
    for (let i = 1; i < column.length; i++) {
      const [a, b] = [column[i - 1], column[i]];
      if (crossings(b, a) >= crossings(a, b)) continue;
      column[i - 1] = b;
      column[i] = a;
      better = true;
    }
  }
  number(column);
}

/** Order the columns, and the ports that may be. */
function orderColumns(columns: Item[][]) {
  const sortPorts = (each: Item) => {
    if (!each.free) return;
    for (const side of SIDES) {
      sortSome(each.ports[side], (port) =>
        mean(
          each.links[side]
            .filter((l) => l[side] === port)
            .map((l) => rank(l, side)),
        ),
      );
    }
  };
  const total = () =>
    columns.reduce((sum, column) => sum + crossingsAfter(column), 0);
  const all = columns.flat();
  const keep = () => ({
    crossings: total(),
    columns: columns.map((c) => [...c]),
    ports: all.map(({ ports }) => ({ in: [...ports.in], out: [...ports.out] })),
  });
  const restore = (kept: ReturnType<typeof keep>) => {
    kept.columns.forEach((c, i) => {
      columns[i].splice(0, c.length, ...c);
      number(columns[i]);
    });
    all.forEach((each, i) => {
      const { in: inputs, out } = kept.ports[i];
      each.ports = { in: [...inputs], out: [...out] };
    });
  };

  columns.forEach(number);
  const start = keep();
  let best = start;
  // Which end to begin at can make a difference.
  for (const first of [0, 1]) {
    restore(start);
    for (let pass = 0; pass < ORDER_PASSES && best.crossings; pass++) {
      const side: Side = (pass + first) % 2 ? "out" : "in";
      const way = side === "in" ? columns : [...columns].reverse();
      for (const column of way) {
        sortSome(column, (each) =>
          mean(each.links[side].map((l) => rank(l, side))),
        );
        number(column);
        column.forEach(sortPorts);
      }
      for (const column of way) swapNeighbours(column);
      all.forEach(sortPorts);
      const now = keep();
      if (now.crossings < best.crossings) best = now;
    }
  }
  restore(best);
}

/** How strongly a line wants to be straight: most where it passes columns. */
const pull = ({ from, to }: Link) =>
  isLane(from) ? (isLane(to) ? 8 : 2) : isLane(to) ? 2 : 1;

/** Where an item has to be to make a link straight. */
const levelWith = (each: Item, link: Link, side: Side) => {
  const end = other(link, side);
  const [mine, theirs] =
    side === "in" ? [link.in, link.out] : [link.out, link.in];
  const far = side === "in" ? "out" : "in";
  return end.y + portY(end, far, theirs) - portY(each, side, mine);
};

/** The least from the top of one to the top of the next. */
const apart = (above: Item, below: Item) =>
  above.box.height +
  above.below +
  (isLane(above) || isLane(below) ? LANE_GAP : MACHINE_GAP);

/**
 * Put a column as close as possible to where its lines want it, in its order and
 * without overlap: those that would overlap take the middle of what they want.
 */
function settleColumn(column: Item[], sides: readonly Side[]) {
  const blocks: { at: number; weight: number; items: number }[] = [];
  const offsets: number[] = [];
  column.forEach((each, i) => {
    offsets.push(i ? offsets[i - 1] + apart(column[i - 1], each) : 0);
    const wishes = sides.flatMap((side) =>
      each.links[side].map((l) => ({
        y: levelWith(each, l, side),
        by: pull(l),
      })),
    );
    // Without a wish it stays, but gives way.
    if (!wishes.length) wishes.push({ y: each.y, by: 0.01 });
    const weight = wishes.reduce((sum, w) => sum + w.by, 0);
    const at = wishes.reduce((sum, w) => sum + w.y * w.by, 0) / weight;
    blocks.push({ at: at - offsets[i], weight, items: 1 });
    while (blocks.length > 1) {
      const [a, b] = blocks.slice(-2);
      if (a.at <= b.at) break;
      const both = a.weight + b.weight;
      blocks.splice(-2, 2, {
        at: (a.at * a.weight + b.at * b.weight) / both,
        weight: both,
        items: a.items + b.items,
      });
    }
  });
  let i = 0;
  for (const { at, items } of blocks) {
    for (let n = 0; n < items; n++, i++) column[i].y = at + offsets[i];
  }
}

/** Give everything its height; machines on the lines of the grid. */
function place(columns: Item[][], step: number) {
  const nodes = columns.flat().filter((i) => i.node);
  const panels = columns.flat().filter((i) => i.panel);
  const highest = () => Math.min(...nodes.map((n) => n.y - n.box.top));
  // The panels are level with the highest machine, see `Canvas`.
  const settlePanels = () => {
    const top = highest();
    for (const each of panels) each.y = top + each.box.top;
  };
  const inner = columns.filter((column) => !column.some((i) => i.panel));
  // Not from where things are now, or a second time would change them again.
  for (const column of inner) {
    for (const each of column) each.y = 0;
    settleColumn(column, []);
  }
  for (let pass = 0; pass < PLACE_PASSES; pass++) {
    settlePanels();
    const side: Side = pass % 2 ? "out" : "in";
    // First let one side follow the other, then find the middle.
    const sides = pass < PLACE_PASSES / 2 ? [side] : SIDES;
    for (const column of side === "in" ? inner : [...inner].reverse()) {
      settleColumn(column, sides);
    }
  }

  const round = (each: Item, y: number, by = Math.round) =>
    each.node ? by((y - each.box.top) / step) * step + each.box.top : by(y);
  for (const column of inner) {
    column.forEach((each, i) => {
      const above = column[i - 1];
      const least = above ? above.y + apart(above, each) : -Infinity;
      each.y = round(each, each.y);
      if (each.y < least) each.y = round(each, least, Math.ceil);
    });
  }
  settlePanels();
  const top = highest();

  // What is nearly straight gets straight.
  const straight = (each: Item, y: number) =>
    SIDES.flatMap((side) =>
      each.links[side]
        .filter((l) => isLevel(levelWith(each, l, side), y))
        .map(pull),
    ).reduce((a, b) => a + b, 0);
  for (let better = true; better;) {
    better = false;
    for (const column of inner) {
      column.forEach((each, i) => {
        const [above, below] = [column[i - 1], column[i + 1]];
        const least = above ? above.y + apart(above, each) : -Infinity;
        const most = below ? below.y - apart(each, below) : Infinity;
        let now = straight(each, each.y);
        const near = isLane(each) ? NEAR.lane : NEAR.machine;
        for (const side of SIDES) {
          for (const link of each.links[side]) {
            const y = round(each, levelWith(each, link, side));
            if (y < least || y > most || Math.abs(y - each.y) > near) continue;
            const then = straight(each, y);
            if (then <= now) continue;
            const old = each.y;
            each.y = y;
            // The panels would move along, and their lines with them.
            if (panels.length && highest() !== top) {
              each.y = old;
              continue;
            }
            now = then;
            better = true;
          }
        }
      });
    }
  }
}

interface Group {
  /** From the top left corner. */
  spots: { node: PlanNode; at: Point }[];
  waypoints: Map<PlanConnection, Point[]>;
  width: number;
  height: number;
}

/** Lay out what hangs together. */
function arrange(group: Item[], grid: Grid, label: Sizes["label"]): Group {
  const back = breakCircles(group);
  assignColumns(group);
  const routes = addLanes(group, label.height);
  const columns: Item[][] = [];
  for (const each of group) (columns[each.column] ??= []).push(each);
  orderColumns(columns);
  place(columns, grid.y);

  /** Where each column starts, and how far its machines reach from there. */
  const reach = columns.map((column) => {
    const boxes = column.filter((i) => i.node).map((i) => i.box);
    if (!boxes.length) return { left: 0, right: 0 };
    const left = Math.min(...boxes.map((b) => b.left));
    return { left, right: Math.max(...boxes.map((b) => b.left + b.width)) };
  });
  const first = columns[0].some((i) => i.panel) ? 1 : 0;
  const x: number[] = [];
  reach.forEach(({ left }, i) => {
    const before = i > first ? x[i - 1] + reach[i - 1].right : 0;
    const least = i > first ? before + COLUMN_GAP + label.width - left : 0;
    x.push(Math.ceil(least / grid.x) * grid.x);
  });
  const before = (column: number) => x[column] + reach[column].left - TURN;
  const after = (column: number) => x[column] + reach[column].right + TURN;

  /** Those without inputs go to the right, so that their lines start free. */
  const xOf = ({ box, column, ports }: Item) => {
    const room = reach[column].right - box.left - box.width;
    const aside = ports.in.length ? 0 : Math.floor(room / grid.x) * grid.x;
    return x[column] + aside;
  };
  const portOf = (at: Item, side: Side, port: number): Point => {
    const y = at.y + portY(at, side, port);
    if (at.panel === "in") return { x: -COLUMN_GAP, y };
    if (at.panel) {
      const last = at.column - 1;
      return { x: x[last] + reach[last].right + COLUMN_GAP, y };
    }
    const edge = side === "in" ? 0 : at.box.width;
    return { x: xOf(at) + at.box.left + edge, y };
  };
  /** Whether a line from `a` to `b` is above or below its machine by `edge`. */
  const cuts = (a: Point, b: Point, edge: number) =>
    Math.abs(((b.y - a.y) * (edge - a.x)) / (b.x - a.x)) > MACHINE_GAP;

  const waypoints = new Map<PlanConnection, Point[]>();
  for (const { from, to, out, in: input, line, lanes } of routes) {
    const [start, end] = [portOf(from, "out", out), portOf(to, "in", input)];
    const points = lanes.flatMap((lane) => [
      { x: before(lane.column), y: middle(lane) },
      { x: after(lane.column), y: middle(lane) },
    ]);
    // Only where the line bends.
    const bends = points.filter(
      ({ y }, i) =>
        !isLevel((points[i - 1] ?? start).y, y) ||
        !isLevel((points[i + 1] ?? end).y, y),
    );
    // Beside a wider machine it first has to get out of the column.
    const [right, left] = [
      x[from.column] + reach[from.column].right,
      x[to.column] + reach[to.column].left,
    ];
    if (from.node && cuts(start, bends[0] ?? end, right)) {
      bends.unshift({ x: after(from.column), y: start.y });
    }
    if (to.node && cuts(end, bends[bends.length - 1] ?? start, left)) {
      bends.push({ x: before(to.column), y: end.y });
    }
    waypoints.set(line, bends);
  }
  // Lines back go below everything that is between, the shortest closest.
  const depth = columns.map((c) => Math.max(...c.map(bottom)));
  const length = ({ from, to }: Link) => from.column - to.column;
  for (const link of back.sort((a, b) => length(a) - length(b))) {
    const [left, right] = [link.to.column, link.from.column];
    const y =
      Math.max(...depth.slice(left, right + 1)) + LANE_GAP + label.height / 2;
    depth.fill(y + label.height / 2, left, right + 1);
    waypoints.set(link.line, [
      { x: after(right), y },
      { x: before(left), y },
    ]);
  }

  const inner = group.filter((i) => !i.panel);
  const top = Math.min(...inner.map((i) => i.y));
  // Whole steps of the grid, so that what is on it stays so.
  const up = Math.floor(top / grid.y) * grid.y;
  for (const points of waypoints.values()) points.forEach((p) => (p.y -= up));
  return {
    spots: inner.flatMap((i) =>
      i.node
        ? [{ node: i.node, at: { x: xOf(i), y: i.y - i.box.top - up } }]
        : [],
    ),
    waypoints,
    width: Math.max(...inner.map((i) => x[i.column] + reach[i.column].right)),
    height: Math.max(...depth) - up,
  };
}

/**
 * Rearrange the machines on a canvas, `null` for the top level, so that lines
 * cross as little as possible and nothing overlaps. Their waypoints are replaced
 * by the ones that lead long lines around machines. The top left corner stays.
 */
export function tidy(
  plan: Plan,
  recipes: Recipes,
  level: string | null,
  grids: { machines: Grid; waypoints: Grid },
  sizes: Sizes,
): Plan {
  const old = plan.nodes.filter((n) => n.parent === level);
  if (!old.length) return plan;
  const grid = grids.machines.on ? grids.machines : { on: true, x: 1, y: 1 };
  const { items, lines } = read(plan, recipes, level, sizes);
  const all = split(items);
  const groups = all.filter((g) => g.some((i) => i.node));
  /** Lines from panel to panel, with no machine on either. */
  const passing = all
    .filter((g) => !groups.includes(g))
    .flatMap((g) => g.flatMap((i) => i.links.out))
    .sort((a, b) => share(a.from, "out", a.out) - share(b.from, "out", b.out));
  const connected = groups.filter((g) => g.some((i) => i.panel));
  const rest = groups.filter((g) => !connected.includes(g));
  // The largest first, and what is loose at the end.
  const arranged = [
    ...connected.map((g) => arrange(g, grid, sizes.label)),
    ...rest
      .map((g) => arrange(g, grid, sizes.label))
      .sort((a, b) => b.height - a.height),
  ];

  // In rows, about as wide as a screen.
  const area = arranged.reduce(
    (sum, g) => sum + (g.width + GROUP_GAP) * (g.height + GROUP_GAP),
    0,
  );
  const widest = Math.max(Math.sqrt(area * 2), ...arranged.map((g) => g.width));
  const places = new Map<PlanNode, Point>();
  const waypoints = new Map<PlanConnection, Point[]>();
  const corner = { x: 0, y: 0 };
  let row = 0;
  const step = (length: number, size: number) =>
    Math.ceil((length + GROUP_GAP) / size) * size;
  for (const group of arranged) {
    // Not beside what goes to the panel at the right.
    const loose = group === arranged[connected.length];
    if (corner.x && (loose || corner.x + group.width > widest)) {
      corner.x = 0;
      corner.y += row;
      row = 0;
    }
    const move = (p: Point) => ({ x: p.x + corner.x, y: p.y + corner.y });
    for (const { node, at } of group.spots) places.set(node, move(at));
    for (const [line, points] of group.waypoints) {
      waypoints.set(line, points.map(move));
    }
    corner.x += step(group.width, grid.x);
    row = Math.max(row, step(group.height, grid.y));
  }

  // Those go above everything.
  const corners = [...places].flatMap(([{ id }, { x, y }]) => {
    const { left, top, width } = sizes.box(id) ?? UNMEASURED;
    return [{ left: x + left, right: x + left + width, top: y + top }];
  });
  const height = sizes.label.height;
  passing.forEach(({ line }, i) => {
    const y =
      Math.min(...corners.map((c) => c.top)) -
      LANE_GAP -
      height / 2 -
      (passing.length - 1 - i) * (height + LANE_GAP);
    waypoints.set(line, [
      { x: Math.min(...corners.map((c) => c.left)) - TURN, y },
      { x: Math.max(...corners.map((c) => c.right)) + TURN, y },
    ]);
  });

  const cornerOf = (all: Point[]) => ({
    x: Math.min(...all.map((p) => p.x)),
    y: Math.min(...all.map((p) => p.y)),
  });
  const now = cornerOf([...places.values()]);
  const then = onGrid(cornerOf(old), grid);
  const shift = (p: Point): Point => ({
    x: p.x + then.x - now.x,
    y: p.y + then.y - now.y,
  });

  const byNode = new Map(items.map((i) => [i.node, i]));
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  let changed = false;
  const nodes = plan.nodes.map((n) => {
    const at = places.get(n);
    if (!at) return n;
    // On the grid once more, against what calculating leaves.
    let next: PlanNode = { ...n, ...onGrid(shift(at), grid) };
    const { free, ports } = byNode.get(n)!;
    for (const side of SIDES) {
      if (free) next = withOrder(next, side, ports[side]);
    }
    if (same(next, n)) return n;
    changed = true;
    return next;
  });
  const connections = plan.connections.map((c) => {
    if (!lines.has(c)) return c;
    const points = (waypoints.get(c) ?? []).map((p) =>
      snapped(shift(p), grids.waypoints),
    );
    if (same(points, c.waypoints ?? [])) return c;
    changed = true;
    const { waypoints: _, ...bare } = c;
    return points.length ? { ...bare, waypoints: points } : bare;
  });
  // The same plan when nothing changed, so that it makes no undo step.
  return changed ? { ...plan, nodes, connections } : plan;
}
