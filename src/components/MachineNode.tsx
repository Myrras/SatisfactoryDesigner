import { memo, useState, type CSSProperties } from "react";
import type { Node, NodeProps } from "@xyflow/react";

import { formatAmount } from "../lib/amount";
import { useT } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { isBuilt, type Progress, type ToBuild } from "../plan/build";
import { isValidLimit, patchOutpost, type Side } from "../plan/operations";
import { usePlanStore } from "../state/planStore";
import { useSettingsStore } from "../state/settingsStore";
import AmountText from "./AmountText";
import BuildInfo from "./BuildInfo";
import Glyph from "./Glyph";
import { machineHover } from "./machineHover";
import Ports, { type PortData } from "./Ports";
import ProblemMark, { type Marked } from "./ProblemMark";
import styles from "./MachineNode.module.css";

export type Machine = Node<
  {
    iconDir: string;
    /** Translated: the recipe, or what it is. */
    name: string;
    /** Translated: the building of a recipe, or the kind of the node. */
    building?: string;
    icon: string;
    in: PortData[];
    out: PortData[];
    outpost: boolean;
    /** `null` for nodes without a limit field. */
    limit: string | null;
    onLimit: (text: string) => void;
    title?: string;
    /** Of the capacity, if it has a mark. */
    capacity?: { color: string; name: string };
    /** Percent. */
    clock?: string;
    /** The value is a number of machines, and not of parts per minute. */
    counted: boolean;
    /** Somersloops. */
    shards?: number;
    autoRound: boolean;
    /** The title is being edited. */
    renaming: boolean;
    onRenamed: () => void;
    value?: string | null;
    /** For a storage: what stays in it per minute, `null` if unknown. */
    stored?: string | null;
    /** Why there is no value, or what is wrong with it. */
    reason?: string;
    problem?: Marked;
    /** The value is exactly the limit. */
    reached: boolean;
    /** The value is not the entered one, where it should be. */
    mismatch: boolean;
    /** It makes or uses the part that is looked for, or a list led to it. */
    highlighted: boolean;
    /** In build mode: of all in an outpost, or of the one machine. */
    built?: Progress;
    /** In build mode: what to place, unless it is an outpost of one. */
    build?: ToBuild;
  },
  "machine"
>;

/** `+60` over a storage that fills up, `-30` over one that empties. */
function Stored({ amount }: { amount: string }) {
  const t = useT();
  const { machine, machineHover: hover } = useSettingsStore(
    (s) => s.settings.numbers,
  );
  const sign = amount.startsWith("-") ? "" : "+";
  return (
    <div
      className={styles.stored}
      data-sign={sign || "-"}
      title={`${sign}${formatAmount(amount, hover)} ${t("storage.kept")}`}
    >
      {`${sign}${formatAmount(amount, machine)}`}
    </div>
  );
}

function MachineNode({ id, data }: NodeProps<Machine>) {
  const update = usePlanStore((s) => s.update);
  const endGroup = usePlanStore((s) => s.endGroup);
  const format = useSettingsStore((s) => s.settings.numbers.machine);
  const t = useT();
  const { iconDir, name, building, limit, value, title, renaming } = data;
  const { capacity, clock, shards, autoRound, built, build } = data;
  // Taken when the pointer comes: following every calculation would be waste.
  const [hover, setHover] = useState<string>();
  /** An own title takes the place of the name, which then goes below it. */
  const named = title && title !== name;
  const below = build
    ? // Which building it is matters most here.
      [
        building !== name && building,
        build.capacity && t(build.capacity),
        named && name,
      ]
        .filter(Boolean)
        .join(" · ")
    : named
      ? name
      : building !== name
        ? building
        : undefined;

  const counted = data.counted && value !== null;
  const done = isBuilt(built);
  const stored = data.stored && data.stored !== "0" && (
    <Stored amount={data.stored} />
  );

  const ports = (side: Side) =>
    data[side].length > 0 && (
      <div className={styles.side}>
        <Ports node={id} iconDir={iconDir} side={side} ports={data[side]} />
      </div>
    );

  return (
    <div
      className={styles.node}
      data-in={data.in.length || undefined}
      data-out={data.out.length || undefined}
      data-outpost={data.outpost || undefined}
      data-highlight={data.highlighted || undefined}
      data-built={done || undefined}
      data-build={!!build || undefined}
    >
      <div
        className={styles.body}
        title={[title !== name && title, hover ?? name]
          .filter(Boolean)
          .join("\n")}
        onPointerEnter={() =>
          setHover(machineHover(id, name, t, build, shards))
        }
      >
        {capacity && (
          <span
            className={styles.capacity}
            style={{ background: capacity.color }}
            title={t(capacity.name)}
          />
        )}
        {!!shards && (
          <span className={styles.shards} title={t("Somersloop")}>
            <img src={iconSrc(iconDir, "Somersloop")} alt={t("Somersloop")} />
            {shards}
          </span>
        )}
        {renaming ? (
          <input
            autoFocus
            className={`nodrag nopan ${styles.rename}`}
            aria-label={t("title")}
            autoComplete="off"
            spellCheck={false}
            value={title}
            onFocus={(e) => e.target.select()}
            onChange={(e) =>
              update(
                (plan) => patchOutpost(plan, id, { title: e.target.value }),
                `title:${id}`,
              )
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") {
                e.currentTarget.blur();
              }
            }}
            onBlur={() => {
              endGroup();
              data.onRenamed();
            }}
          />
        ) : (
          <div className={styles.title}>{title || name}</div>
        )}
        {below && <div className={styles.building}>{below}</div>}
        <img
          className={styles.machine}
          src={iconSrc(iconDir, data.icon)}
          alt={name}
          draggable={false}
        />
        {build && (
          <BuildInfo
            iconDir={iconDir}
            build={build}
            narrow={!data.in.length || !data.out.length}
            reason={data.reason}
            entered={data.mismatch && limit ? limit.trim() : undefined}
            stored={stored}
          />
        )}
        {clock && !build && (
          <span
            className={styles.clock}
            data-auto={autoRound || undefined}
            data-changed={clock !== "100" || undefined}
            title={t("clock")}
          >
            {clock}%
          </span>
        )}
        <div className={styles.numbers}>
          {value !== undefined && !build && (
            <div
              className={styles.value}
              data-mismatch={data.mismatch || undefined}
              data-counted={counted || undefined}
              style={
                {
                  "--chars":
                    (value === null ? 1 : formatAmount(value, format).length) +
                    (counted ? 1 : 0),
                } as CSSProperties
              }
            >
              <AmountText amount={value} place="machine" reason={data.reason} />
            </div>
          )}
          {!build && stored}
          {limit !== null && (
            <input
              className={`nodrag nopan ${styles.limit}`}
              aria-label={`${t("limit")}: ${name}`}
              aria-invalid={!isValidLimit(limit)}
              title={t(isValidLimit(limit) ? "limit" : "invalidLimit")}
              data-auto={autoRound || undefined}
              data-reached={data.reached || undefined}
              inert={!!built}
              autoComplete="off"
              spellCheck={false}
              // For `:placeholder-shown`: without a limit there is no box.
              placeholder=" "
              value={limit}
              // Typing is one undo step until the field loses focus.
              onChange={(e) => data.onLimit(e.target.value)}
              onBlur={endGroup}
            />
          )}
        </div>
      </div>
      {data.problem && <ProblemMark {...data.problem} />}
      {!!built?.all && (
        <span className={styles.check} data-editing>
          {done && <Glyph name="tick" />}
          {data.outpost && `${built.built}/${built.all}`}
        </span>
      )}
      {!!built?.all && data.outpost && (
        <progress
          className={styles.progress}
          data-editing
          aria-hidden
          max={built.all}
          value={built.built}
        />
      )}
      {ports("in")}
      {ports("out")}
    </div>
  );
}

export default memo(MachineNode);
