import { Fragment, useEffect, useRef, useState } from "react";

import type { NumberFormat, Place, Settings as Values } from "../ipc/types";
import { useT, type Key } from "../lib/i18n";
import { LANGUAGES } from "../lib/language";
import { snapMachines, snapWaypoints, type SnapScope } from "../plan/layout";
import { usePlanStore } from "../state/planStore";
import { useSettingsStore } from "../state/settingsStore";
import GameData from "./GameData";
import MachineDefaults from "./MachineDefaults";
import { useDismiss } from "./useDismiss";
import styles from "./Settings.module.css";

const SIZES = [75, 90, 100, 110, 125, 150, 175, 200];

const GRIDS = [
  ["machineGrid", "grid.machines", snapMachines],
  ["waypointGrid", "grid.waypoints", snapWaypoints],
] as const;

const SCOPES: [SnapScope, Key][] = [
  ["everything", "scope.everything"],
  ["outpost", "scope.outpost"],
  ["selected", "scope.selected"],
];

const PLACES: [Place | `${Place}Hover`, Key][] = [
  ["machine", "number.machine"],
  ["connection", "number.line"],
  ["port", "number.port"],
  ["machineHover", "number.machine.hover"],
  ["connectionHover", "number.line.hover"],
  ["portHover", "number.port.hover"],
  ["power", "power"],
  ["powerHover", "number.power.hover"],
  ["sinkPoints", "sinkPoints"],
  ["sinkPointsHover", "sinkPoints.hover"],
  ["summary", "number.summary"],
  ["summaryHover", "number.summary.hover"],
];

/** Takes over a whole number in range once it is committed. */
function NumberInput({
  id,
  label,
  value,
  min,
  max,
  onCommit,
}: {
  id?: string;
  label?: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  // The native event: React's `onChange` also fires for each keystroke.
  useEffect(() => {
    const input = ref.current!;
    input.value = String(value);
    const commit = () => {
      const n = input.valueAsNumber;
      if (Number.isInteger(n) && n >= min && n <= max) onCommit(n);
      else input.value = String(value);
    };
    input.addEventListener("change", commit);
    return () => input.removeEventListener("change", commit);
  }, [value, min, max, onCommit]);
  // Only for the mouse, as the arrows of the browser: the field has keys.
  const step = (by: 1 | -1) => (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      onClick={() => {
        const input = ref.current!;
        if (by > 0) input.stepUp();
        else input.stepDown();
        input.dispatchEvent(new Event("change"));
      }}
    >
      {by > 0 ? "+" : "−"}
    </button>
  );
  return (
    <span className="stepper">
      {step(-1)}
      <input
        ref={ref}
        id={id}
        aria-label={label}
        type="number"
        min={min}
        max={max}
      />
      {step(1)}
    </span>
  );
}

/** Shows a size while the slider moves, and keeps it once it is let go. */
function SizeInput({
  id,
  name,
}: {
  id: string;
  name: "iconSize" | "factorySize" | "waypointSize";
}) {
  const t = useT();
  const value = useSettingsStore((s) => s.settings[name]);
  const ref = useRef<HTMLInputElement>(null);
  // The native event, as in `NumberInput`.
  useEffect(() => {
    const input = ref.current!;
    const commit = () =>
      useSettingsStore.getState().change({ [name]: input.valueAsNumber });
    input.addEventListener("change", commit);
    return () => input.removeEventListener("change", commit);
  }, [name]);
  return (
    <div className={styles.slider}>
      <input
        ref={ref}
        id={id}
        type="range"
        min={75}
        max={175}
        step={5}
        value={value}
        aria-valuetext={`${value}%`}
        aria-describedby={`${id}-help`}
        onChange={(e) => {
          const size = e.target.valueAsNumber;
          useSettingsStore.setState(({ settings }) => ({
            settings: { ...settings, [name]: size },
          }));
        }}
      />
      <output htmlFor={id}>{value}%</output>
      <button
        type="button"
        aria-describedby={`${id}-help`}
        onClick={() => useSettingsStore.getState().change({ [name]: 100 })}
      >
        {t("size.reset")}
      </button>
      <small id={`${id}-help`}>{t(`${name}.help`)}</small>
    </div>
  );
}

export default function Settings() {
  const { settings, language, error, change } = useSettingsStore();
  const t = useT();
  /** What each grid's Apply button works on. */
  const [scopes, setScopes] = useState<Partial<Record<string, SnapScope>>>({});
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = useRef(() => {
    // A field still being typed in commits when it loses focus.
    (document.activeElement as HTMLElement | null)?.blur();
    useSettingsStore.getState().show(false);
  }).current;
  const ref = useDismiss<HTMLDivElement>(close);
  useEffect(() => () => opener?.focus(), [opener]);

  const select = <T extends string | number>(
    id: string,
    value: T,
    options: [T, string][],
    onChoose: (value: T) => void,
    label?: string,
  ) => (
    <select
      id={id}
      aria-label={label}
      value={value}
      onChange={(e) =>
        onChoose(
          options.find(([option]) => String(option) === e.target.value)![0],
        )
      }
    >
      {options.map(([option, text]) => (
        <option key={option} value={option}>
          {text}
        </option>
      ))}
    </select>
  );

  const field = (id: string, label: string, control: React.ReactNode) => (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      {control}
    </div>
  );

  const grid = ([key, title, snap]: (typeof GRIDS)[number]) => {
    const value = settings[key];
    const set = (patch: Partial<typeof value>) =>
      change({ [key]: { ...value, ...patch } });
    const scope = scopes[key] ?? "everything";
    const size = (axis: "x" | "y", label: Key) =>
      field(
        `${key}-${axis}`,
        t(label),
        <NumberInput
          id={`${key}-${axis}`}
          label={`${t(title)}: ${t(label)}`}
          value={value[axis]}
          min={1}
          max={1000}
          onCommit={(n) => set({ [axis]: n })}
        />,
      );
    return (
      <fieldset key={key} aria-label={t(title)} className={styles.grid}>
        {field(
          key,
          t(title),
          <input
            id={key}
            type="checkbox"
            checked={value.on}
            onChange={(e) => set({ on: e.target.checked })}
          />,
        )}
        {size("x", "grid.x")}
        {size("y", "grid.y")}
        <div className={styles.apply}>
          {select(
            `${key}-scope`,
            scope,
            SCOPES.map(([option, text]) => [option, t(text)]),
            (next) => setScopes({ ...scopes, [key]: next }),
            `${t(title)}: ${t("applyTo")}`,
          )}
          <button
            type="button"
            aria-label={`${t("apply")}: ${t(title)}`}
            onClick={() => {
              const { update, view } = usePlanStore.getState();
              update((p) => snap(p, value, scope, view));
            }}
          >
            {t("apply")}
          </button>
        </div>
      </fieldset>
    );
  };

  const number = (place: keyof Values["numbers"], name: string) => {
    const format = settings.numbers[place];
    const set = (patch: Partial<NumberFormat>) =>
      change({
        numbers: { ...settings.numbers, [place]: { ...format, ...patch } },
      });
    return (
      <tr key={place}>
        <th scope="row">{name}</th>
        <td>
          {select(
            `${place}-style`,
            format.style,
            [
              ["fraction", t("number.fraction")],
              ["decimal", t("number.decimal")],
            ],
            (style) => set({ style }),
            `${name}: ${t("number.style")}`,
          )}
        </td>
        <td>
          <NumberInput
            label={`${name}: ${t("number.decimals")}`}
            value={format.decimals}
            min={0}
            max={10}
            onCommit={(decimals) => set({ decimals })}
          />
        </td>
        <td>
          {select(
            `${place}-rounding`,
            format.rounding,
            [
              ["nearest", t("number.nearest")],
              ["up", t("number.up")],
              ["down", t("number.down")],
            ],
            (rounding) => set({ rounding }),
            `${name}: ${t("number.rounding")}`,
          )}
        </td>
      </tr>
    );
  };

  return (
    <div className={styles.backdrop}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        tabIndex={-1}
        className={styles.panel}
      >
        <header>
          <h1 id="settings-title">{t("settings")}</h1>
          <button type="button" autoFocus onClick={close}>
            {t("close")}
          </button>
        </header>
        {error && (
          <p role="alert" className={styles.error}>
            {t("settingsFailed")}: {error}
          </p>
        )}

        <section aria-labelledby="settings-general">
          <h2 id="settings-general">{t("general")}</h2>
          {field(
            "language",
            t("language"),
            select("language", language, Object.entries(LANGUAGES), (code) =>
              change({ language: code }),
            ),
          )}
          {field(
            "theme",
            t("theme"),
            select(
              "theme",
              settings.theme,
              [
                ["system", t("theme.system")],
                ["light", t("theme.light")],
                ["dark", t("theme.dark")],
              ],
              (theme) => change({ theme }),
            ),
          )}
          {field(
            "ui-size",
            t("interfaceSize"),
            select(
              "ui-size",
              settings.uiSize,
              // A size written into the file by hand stays listed.
              [...new Set([...SIZES, settings.uiSize])]
                .sort((a, b) => a - b)
                .map((size) => [size, `${size}%`]),
              (uiSize) => change({ uiSize }),
            ),
          )}
          {field(
            "factory-size",
            t("factorySize"),
            <SizeInput id="factory-size" name="factorySize" />,
          )}
          {field(
            "waypoint-size",
            t("waypointSize"),
            <SizeInput id="waypoint-size" name="waypointSize" />,
          )}
          {field(
            "icon-size",
            t("iconSize"),
            <SizeInput id="icon-size" name="iconSize" />,
          )}
          {field(
            "drag",
            `${t("dragDistance")} (px)`,
            <NumberInput
              id="drag"
              value={settings.dragSensitivity}
              min={0}
              max={50}
              onCommit={(dragSensitivity) => change({ dragSensitivity })}
            />,
          )}
          {field(
            "solver",
            t("solver"),
            select(
              "solver",
              settings.solver,
              [
                ["full", t("solver.full")],
                ["basic", t("solver.basic")],
                ["manual", t("solver.manual")],
                ["none", t("solver.none")],
              ],
              (solver) => change({ solver }),
            ),
          )}
          {field(
            "check-updates",
            t("update.onStart"),
            <input
              id="check-updates"
              type="checkbox"
              checked={settings.checkUpdates}
              onChange={(e) => change({ checkUpdates: e.target.checked })}
            />,
          )}
        </section>

        <GameData />

        <section aria-labelledby="settings-layout">
          <h2 id="settings-layout">{t("layout")}</h2>
          {field(
            "connection-style",
            t("lines.shape"),
            select(
              "connection-style",
              settings.connectionStyle,
              [
                ["curves", t("lines.curves")],
                ["direct", t("lines.direct")],
                ["2d", t("lines.2d")],
              ],
              (connectionStyle) => change({ connectionStyle }),
            ),
          )}
          {GRIDS.map(grid)}
        </section>

        <MachineDefaults scopes={SCOPES} />

        <section aria-labelledby="settings-saves">
          <h2 id="settings-saves">{t("saves")}</h2>
          {field(
            "autosave",
            t("autosave"),
            <input
              id="autosave"
              type="checkbox"
              checked={settings.autosave}
              onChange={(e) => change({ autosave: e.target.checked })}
            />,
          )}
          {field(
            "interval",
            t("autosave.minutes"),
            <NumberInput
              id="interval"
              value={settings.autosaveMinutes}
              min={1}
              max={1440}
              onCommit={(autosaveMinutes) => change({ autosaveMinutes })}
            />,
          )}
          {field(
            "backups",
            t("backups.keep"),
            <NumberInput
              id="backups"
              value={settings.backups}
              min={1}
              max={1000}
              onCommit={(backups) => change({ backups })}
            />,
          )}
        </section>

        <section aria-labelledby="settings-numbers">
          <h2 id="settings-numbers">{t("number.title")}</h2>
          {(
            [
              ["highlightInvalid", "mark.negative"],
              ["highlightNonMatching", "mark.mismatch"],
            ] as const
          ).map(([key, title]) => (
            <Fragment key={key}>
              {field(
                key,
                t(title),
                <input
                  id={key}
                  type="checkbox"
                  checked={settings[key]}
                  onChange={(e) => change({ [key]: e.target.checked })}
                />,
              )}
            </Fragment>
          ))}
          <table className={styles.numbers}>
            <thead>
              <tr>
                <td />
                <th scope="col">{t("number.style")}</th>
                <th scope="col">{t("number.decimals")}</th>
                <th scope="col">{t("number.rounding")}</th>
              </tr>
            </thead>
            <tbody>{PLACES.map(([place, key]) => number(place, t(key)))}</tbody>
          </table>
        </section>
      </div>
    </div>
  );
}
