/** What is wrong with a plan or holds it back, from its last calculation. */

import { hasLimit, isValidLimit } from "./operations";
import type { CalcResult, Issue, Plan, PlanNode } from "./types";

/** Red, orange, or only good to know. */
export type Level = "error" | "warning" | "info";

export const LEVELS = {
  unknownRecipe: "error",
  unknownSetting: "error",
  wrongPart: "error",
  invalidLimit: "error",
  unsolved: "error",
  negative: "error",
  conflict: "warning",
  unlimited: "warning",
  unentered: "warning",
  unconnected: "warning",
  blueprint: "warning",
  blocked: "info",
  held: "info",
} as const satisfies Record<Issue["kind"] | "invalidLimit", Level>;

export type ProblemKind = keyof typeof LEVELS;

export interface Problem extends Omit<Issue, "kind"> {
  kind: ProblemKind;
}

const ORDER = Object.keys(LEVELS) as ProblemKind[];

/**
 * All of them, the worst first. `marked` tells which wrong numbers the user
 * wants to see, as the canvas colours them.
 */
export function findProblems(
  plan: Plan,
  result: CalcResult | "unknown" | null,
  marked: { negative: boolean; conflict: boolean },
): Problem[] {
  const nodes = new Set(plan.nodes.map((n) => n.id));
  const lines = new Set(plan.connections.map((c) => c.id));
  const problems: Problem[] = plan.nodes
    .filter((n) => hasLimit(n.kind) && !isValidLimit(n.limit))
    .map((n) => ({ kind: "invalidLimit", nodes: [n.id], connections: [] }));
  for (const issue of (result !== "unknown" && result?.issues) || []) {
    const { kind } = issue;
    if ((kind === "negative" || kind === "conflict") && !marked[kind]) continue;
    // What is deleted since then.
    const left = {
      ...issue,
      nodes: issue.nodes.filter((id) => nodes.has(id)),
      connections: issue.connections.filter((id) => lines.has(id)),
    };
    if (left.nodes.length) problems.push(left);
  }
  return problems.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}

/** How many there are to solve, and how bad the worst is. */
export function count(problems: Problem[]) {
  const levels = problems.map((p) => LEVELS[p.kind] as Level);
  const all = levels.filter((level) => level !== "info").length;
  const level: Level = levels.includes("error")
    ? "error"
    : all
      ? "warning"
      : "info";
  return { all, level };
}

/** Per outpost the problems somewhere inside it, without what is only good to know. */
export function problemsInside(nodes: PlanNode[], problems: Problem[]) {
  const parents = new Map(nodes.map((n) => [n.id, n.parent]));
  const inside = new Map<string, Problem[]>();
  for (const problem of problems) {
    if (LEVELS[problem.kind] === "info") continue;
    const outposts = new Set<string>();
    for (const id of problem.nodes) {
      let at = parents.get(id) ?? null;
      while (at !== null && !outposts.has(at)) {
        outposts.add(at);
        at = parents.get(at) ?? null;
      }
    }
    for (const id of outposts) {
      inside.set(id, [...(inside.get(id) ?? []), problem]);
    }
  }
  return inside;
}
