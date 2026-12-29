import type { Key } from "../lib/i18n";
import { hasLimit, partAt, type Recipes } from "../plan/operations";
import type { Problem, ProblemKind } from "../plan/problems";
import type { Plan } from "../plan/types";
import { describe } from "./describe";

/** A short name for each kind. */
export const TITLES: Record<ProblemKind, Key> = {
  unknownRecipe: "problem.unknownRecipe",
  unknownSetting: "problem.unknownSetting",
  invalidLimit: "invalidLimit",
  unsolved: "noSteadyState",
  negative: "problem.negative",
  conflict: "problem.conflict",
  unlimited: "problem.unlimited",
  unentered: "problem.unentered",
  unconnected: "problem.unconnected",
  blueprint: "problem.blueprint",
  blocked: "problem.blocked",
  held: "problem.held",
};

/** What is wrong and what to do about it, in plain words. */
export function explain(
  { kind, nodes, connections, port }: Problem,
  plan: Plan,
  recipes: Recipes,
  t: (key: Key) => string,
): string {
  const node = plan.nodes.find((n) => n.id === nodes[0])!;
  const fill = (key: Key, values: Record<string, string> = {}) =>
    t(key).replace(/\{(\w+)\}/g, (all, name: string) => values[name] ?? all);
  const name = node.title || describe(node, recipes, t).name;
  switch (kind) {
    case "unlimited":
    case "unentered": {
      const help = kind === "unlimited" ? "unlimited.help" : "unentered.help";
      if (!connections.length) return t(`${help}.alone`);
      // A splurger or container has no field for it.
      return hasLimit(node.kind)
        ? fill(help, { name })
        : t(`${help}.connected`);
    }
    case "blueprint":
      return fill("waitsHelp", { name });
    case "conflict":
      return fill("conflictHelp", { entered: node.limit.trim() });
    case "invalidLimit":
      return fill("invalidLimitHelp", { entered: node.limit.trim() });
    case "blocked":
      return fill(port?.output ? "blockedOutHelp" : "blockedInHelp", {
        // What a storage is, is the mode it is in.
        mode: describe(node, recipes, t).building ?? "",
      });
    case "held": {
      if (!port) return fill("heldHelp", { solver: t("solver.full") });
      const side = port.output ? "out" : "in";
      const part = partAt(
        plan,
        recipes,
        { node: node.id, port: port.port },
        side,
      );
      return fill(port.output ? "heldOutHelp" : "heldInHelp", {
        part: t(part || "anyPart"),
      });
    }
    case "unknownRecipe":
      return t("unknownRecipeHelp");
    case "unknownSetting":
      return t("unknownSettingHelp");
    case "unsolved":
      return t("noSteadyStateHelp");
    case "negative":
      return t("negativeHelp");
    case "unconnected":
      return t("unconnectedHelp");
  }
}
