import { useEffect, type ReactNode } from "react";

import { formatAmount } from "../lib/amount";
import * as q from "../lib/fraction";
import { useT, type Key } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { materialColor } from "../lib/materials";
import {
  changeNodes,
  colorOf,
  facts,
  parseClock,
  rate,
  set,
  stepClock,
  STORAGE_MODES,
  type Change,
  type Context,
} from "../plan/machines";
import { hasLimit, isValidLimit } from "../plan/operations";
import type { PlanNode, StorageMode } from "../plan/types";
import { usePlanStore } from "../state/planStore";
import AmountText from "./AmountText";
import DraftInput from "./DraftInput";
import type { PortData } from "./Ports";
import styles from "./NodeSettings.module.css";

/**
 * What can be set on the node `node`. A change goes to all of `ids` that have
 * the setting.
 */
export default function NodeSettings({
  node,
  ids,
  context,
  iconDir,
  name,
  building,
  icon,
  in: inputs,
  out: outputs,
}: {
  node: PlanNode;
  ids: ReadonlySet<string>;
  context: Context;
  iconDir: string;
  /** As on the machine, see `Machine`. */
  name: string;
  building?: string;
  icon: string;
  in: PortData[];
  out: PortData[];
}) {
  const t = useT();
  const { update, endGroup, result, plan } = usePlanStore();
  // The panel can close while a field still has its undo step open.
  useEffect(() => endGroup, [endGroup]);

  const now = { ...context, multipliers: plan.multipliers };
  const has = facts(node, now);
  const { kind } = node;
  const numbers = result === "unknown" ? null : result;
  const value = numbers?.values[node.id];
  const rounded = numbers?.clocks[node.id];

  const change = (change: Change, group?: string) =>
    update(
      (p) =>
        changeNodes(p, ids, (n) =>
          set(n, { ...context, multipliers: p.multipliers }, change),
        ),
      group,
    );
  const step = (up: boolean) =>
    update((p) =>
      changeNodes(p, ids, (n) =>
        stepClock(
          n,
          { ...context, multipliers: p.multipliers },
          numbers?.values[n.id],
          numbers?.clocks[n.id],
          up,
        ),
      ),
    );

  const title = kind.type === "outpost" ? kind.title : (node.title ?? "");
  const clock = has.autoRound
    ? rounded === undefined
      ? ""
      : formatAmount(rounded)
    : (node.clock ?? "100");
  /** With parts per minute the value does not say how many machines. */
  const one = has.ppm ? rate(node, now) : null;
  let machines: string | null = null;
  const shown = q.parse(value);
  if (one?.n && shown) {
    const count = q.div(shown, one);
    machines = q.text(has.autoRound ? q.fraction(q.ceil(count)) : count);
  }
  const count = has.ppm ? machines : hasLimit(kind) ? value : null;
  const below =
    title && title !== name ? name : building !== name ? building : undefined;
  const limitName = has.ppm
    ? "limit.perMinute"
    : kind.type === "outpost"
      ? "limit"
      : "limit.machines";

  const image = (name: string) => <img src={iconSrc(iconDir, name)} alt="" />;
  const row = (label: Key, control: ReactNode, id?: string) => (
    <div className={styles.row}>
      <span id={id}>{t(label)}</span>
      {control}
    </div>
  );
  const field = (label: Key, control: ReactNode, help?: Key) => (
    <label className={styles.row} title={help && t(help)}>
      <span>{t(label)}</span>
      {control}
    </label>
  );
  /** Radio buttons, each with its picture. */
  const choose = (
    label: Key,
    value: string | undefined,
    options: {
      value: string;
      text?: string;
      name?: Key;
      help?: Key;
      mark: ReactNode;
    }[],
    pick: (value: string) => Change,
  ) => (
    <div className="segments" role="radiogroup" aria-label={t(label)}>
      {options.map(({ value: option, text, name, help, mark }) => (
        <label key={option} title={t(help ?? name ?? option)}>
          <input
            type="radio"
            name={label}
            aria-label={name && t(name)}
            checked={option === value}
            onChange={() => change(pick(option))}
          />
          {mark}
          {text ?? t(option)}
        </label>
      ))}
    </div>
  );
  const capacities = has.info?.capacities ?? [];
  const capacity = choose(
    "capacity",
    has.capacity?.name,
    capacities.map(({ name, color }) => ({
      value: name,
      // The mark, as on the machine.
      mark: (
        <span className={styles.mark} style={{ background: colorOf(color) }} />
      ),
    })),
    (capacity) => ({ capacity }),
  );
  const rates = (label: Key, ports: PortData[]) =>
    ports.length > 0 && (
      <ul aria-label={t(label)}>
        {ports.map(({ port, part, amount, reason }) => (
          <li key={port} title={t(part || "anyPart")}>
            <img
              src={iconSrc(iconDir, part)}
              alt={t(part || "anyPart")}
              style={{ borderColor: materialColor(part) }}
            />
            {amount !== undefined && (
              <AmountText amount={amount} place="port" reason={reason} />
            )}
          </li>
        ))}
      </ul>
    );

  return (
    <>
      <header className={styles.header}>
        <img src={iconSrc(iconDir, icon)} alt="" />
        <div className={styles.name}>
          <h2>{title || name}</h2>
          {below && <div>{below}</div>}
          {ids.size > 1 && (
            <div className={styles.many}>
              {t("scope.selected")}: {ids.size}
            </div>
          )}
        </div>
        {count != null && (
          <span className={styles.count} title={t("machines")}>
            {formatAmount(count)}×
          </span>
        )}
        {inputs.length + outputs.length > 0 && (
          <div className={styles.rates}>
            {rates("inputs", inputs)}
            <span aria-hidden="true">→</span>
            {rates("outputs", outputs)}
            {[...inputs, ...outputs].some((p) => p.amount !== undefined) && (
              <span>{t("perMinute.short")}</span>
            )}
          </div>
        )}
      </header>
      <div className={styles.settings}>
        {field(
          "title",
          <input
            autoComplete="off"
            spellCheck={false}
            value={title}
            placeholder={name}
            onChange={(e) =>
              change({ title: e.target.value }, `set:title:${node.id}`)
            }
            onBlur={endGroup}
          />,
        )}
        {has.variants.length > 0 && (
          <div className={styles.variants}>
            {choose(
              "variant",
              node.machine ?? has.byDefault.machine,
              has.variants.map((value) => ({ value, mark: image(value) })),
              (machine) => ({ machine }),
            )}
          </div>
        )}
        {capacities.length > 0 &&
          (capacities.length > 3 ? (
            <div className={styles.wide}>{capacity}</div>
          ) : (
            row("capacity", capacity)
          ))}
        {kind.type === "storage" && (
          <div className={styles.modes}>
            {choose(
              "storage.fillLevel",
              kind.mode,
              STORAGE_MODES.map(([mode, label, help]) => ({
                value: mode,
                text: t(label),
                help,
                mark: <span className={styles.fill} data-mode={mode} />,
              })),
              (mode) => ({ mode: mode as StorageMode }),
            )}
          </div>
        )}
        {hasLimit(kind) &&
          row(
            "limit",
            <div className={styles.limit}>
              {has.rated &&
                choose(
                  "limit",
                  has.ppm ? "perMinute" : "machines",
                  [
                    {
                      value: "machines",
                      name: "machines",
                      text: "×",
                      mark: image(icon),
                    },
                    {
                      value: "perMinute",
                      name: "perMinute",
                      text: t("perMinute.short"),
                      mark: image(
                        (outputs[0] ?? inputs[0] ?? { part: "" }).part,
                      ),
                    },
                  ],
                  (unit) => ({ ppm: unit === "perMinute" }),
                )}
              <input
                autoComplete="off"
                spellCheck={false}
                aria-label={t(limitName)}
                title={t(limitName)}
                data-auto={has.autoRound || undefined}
                aria-invalid={!isValidLimit(node.limit)}
                value={node.limit}
                onChange={(e) =>
                  change({ limit: e.target.value }, `set:limit:${node.id}`)
                }
                onBlur={endGroup}
              />
            </div>,
          )}
        {(has.clockable || node.clock !== undefined) &&
          row(
            "clock.percent",
            <span className="stepper">
              <button
                type="button"
                aria-label={t("clock.lower")}
                title={t("clock.stepHelp")}
                disabled={!shown}
                onClick={() => step(false)}
              >
                −
              </button>
              <DraftInput
                aria-labelledby="clock-label"
                data-auto={has.autoRound || undefined}
                placeholder="?"
                value={clock}
                valid={(text) => !!parseClock(text)}
                onValue={(clock) => change({ clock }, `set:clock:${node.id}`)}
              />
              <button
                type="button"
                aria-label={t("clock.raise")}
                title={t("clock.stepHelp")}
                disabled={!shown}
                onClick={() => step(true)}
              >
                +
              </button>
            </span>,
            "clock-label",
          )}
        {has.rounds &&
          field(
            "wholeMachines",
            <input
              type="checkbox"
              checked={has.autoRound}
              onChange={(e) => change({ autoRound: e.target.checked })}
            />,
            "wholeMachines.help",
          )}
        {has.shards > 0 &&
          row(
            "Somersloop",
            <div
              className={styles.slots}
              role="group"
              aria-label={t("Somersloop")}
            >
              {Array.from({ length: has.shards }, (_, i) => i + 1).map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={`${t("Somersloop")} ${n}`}
                  aria-pressed={n <= (node.shards ?? 0)}
                  // The last one that is in comes out again.
                  onClick={() =>
                    change({ shards: n === node.shards ? n - 1 : n })
                  }
                >
                  {image("Somersloop")}
                </button>
              ))}
            </div>,
          )}
      </div>
    </>
  );
}
