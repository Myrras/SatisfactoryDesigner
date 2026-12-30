import { useEffect, useRef } from "react";
import type { KeyboardEvent } from "react";

import { useT } from "../lib/i18n";
import { dateLocale } from "../lib/language";
import type { Level } from "../plan/problems";
import { useDrawStore } from "../state/drawStore";
import { useFileStore } from "../state/fileStore";
import { useOptimiserStore } from "../state/optimiserStore";
import { usePlanStore } from "../state/planStore";
import { useSettingsStore } from "../state/settingsStore";
import { useShareStore } from "../state/shareStore";
import Glyph from "./Glyph";
import { ITEMS, menuKeys } from "./menuKeys";
import SharePanel from "./SharePanel";
import { useDismiss } from "./useDismiss";
import { isMac, type EditActions } from "./useEditKeys";
import styles from "./AppMenu.module.css";

interface Item {
  label: string;
  /** The key that goes with Cmd or Ctrl. */
  key?: string;
  shift?: boolean;
  disabled?: boolean;
  /** For what is on or off. */
  checked?: boolean;
  run: () => void;
  /** Opens another view, so the menu stays. */
  stays?: boolean;
}

export interface ProblemButton {
  all: number;
  level: Level;
  /** Their list is open. */
  open: boolean;
  onToggle: () => void;
}

/** The menu button at the top right, and the messages under it. */
export default function AppMenu({
  editing,
  hasSelection,
  hasNodes,
  onTidy,
  onReplaced,
  onVisit,
  onPicture,
  problems,
}: {
  editing: EditActions;
  hasSelection: boolean;
  hasNodes: boolean;
  onTidy: () => void;
  /** Another factory was imported. */
  onReplaced: () => void;
  /** Go to where the friend is. */
  onVisit: () => void;
  /** Left out if there is nothing on the canvas. */
  onPicture?: () => void;
  /** Left out if there is nothing to list. */
  problems?: ProblemButton;
}) {
  const file = useFileStore();
  const t = useT();
  const showSettings = useSettingsStore((s) => s.show);
  const showOptimiser = useOptimiserStore((s) => s.show);
  const panel = useSettingsStore((s) => s.settings.summary);
  const change = useSettingsStore((s) => s.change);
  const language = useSettingsStore((s) => s.language);
  const locale = dateLocale(language);
  const { plan, past, future, shared, building } = usePlanStore();
  const level = usePlanStore((s) => s.view.level);
  const worldMap = useSettingsStore((s) => s.settings.worldMap);
  const realisticMap = useSettingsStore((s) => s.settings.realisticMap);
  const toggleMap = () => change({ worldMap: !worldMap });
  /** What is on the map stays on its place. */
  const pinned = worldMap && level === null;
  const { drawing, clear } = useDrawStore();
  const drawn = useDrawStore((s) => s.own.some((o) => o.level === level));
  const unseen = useShareStore((s) => s.status === "connected" && s.blind);
  const toggleDrawing = () => {
    useDrawStore.setState({ drawing: !drawing });
    if (!drawing && unseen) file.notify(t("draw.unseen"));
  };
  const toggleBuilding = () => usePlanStore.setState({ building: !building });
  const sharing = useShareStore((s) => s.open);
  const status = useShareStore((s) => s.status);
  const ended = useShareStore((s) => s.status === "off" && !!s.reason);
  const showSharing = useShareStore((s) => s.show);
  const view = file.menu;
  const close = useRef(() => {
    useFileStore.getState().showMenu(null);
    useShareStore.getState().show(false);
  }).current;
  const ref = useDismiss<HTMLDivElement>(close);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (view) ref.current?.querySelector<HTMLElement>(ITEMS)?.focus();
  }, [view, ref]);

  const copy = async (cut: boolean) => {
    const text = editing.copy();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      // Only once it is safely on the clipboard.
      if (cut) editing.remove();
    } catch {
      file.notify(t("clipboardWrite"));
    }
  };

  const paste = async () => {
    try {
      editing.paste(await navigator.clipboard.readText());
    } catch {
      file.notify(t("clipboardRead"));
    }
  };

  const show = async (replaced: Promise<boolean>) => {
    if (await replaced) onReplaced();
  };

  const main: (Item | null)[] = [
    {
      label: t("edit.undo"),
      key: "Z",
      disabled: drawing ? !drawn : shared ? !shared.canUndo : !past.length,
      run: editing.undo,
    },
    {
      label: t("edit.redo"),
      key: "Z",
      shift: true,
      disabled: drawing || (shared ? !shared.canRedo : !future.length),
      run: editing.redo,
    },
    null,
    {
      label: t("edit.cut"),
      key: "X",
      disabled: !hasSelection,
      run: () => void copy(true),
    },
    {
      label: t("edit.copy"),
      key: "C",
      disabled: !hasSelection,
      run: () => void copy(false),
    },
    {
      label: t("edit.paste"),
      key: "V",
      disabled: building || drawing,
      run: () => void paste(),
    },
    {
      label: t("edit.selectAll"),
      key: "A",
      disabled: !hasNodes,
      run: editing.selectAll,
    },
    { label: t("tidy"), disabled: !hasNodes || pinned, run: onTidy },
    null,
    {
      label: t("save"),
      key: "S",
      // A guest has nothing of its own to save.
      disabled: shared?.guest || plan === file.saved,
      run: editing.save,
    },
    { label: `${t("export")}…`, run: () => void file.exportFile() },
    {
      label: `${t("picture")}…`,
      disabled: !onPicture || file.picturing,
      run: () => onPicture?.(),
    },
    {
      label: `${t("import.file")}…`,
      // It would replace the factory of the friend.
      disabled: shared?.guest,
      run: () => void show(file.importFile()),
    },
    {
      label: `${t("import.backup")}…`,
      disabled: shared?.guest || !file.backups.length,
      stays: true,
      run: () => file.showMenu("backups"),
    },
    null,
    {
      label: t("buildMode"),
      checked: building,
      run: toggleBuilding,
    },
    {
      label: t("worldMap"),
      checked: worldMap,
      disabled: level !== null,
      run: toggleMap,
    },
    { label: `${t("share")}…`, run: () => showSharing(true) },
    { label: t("settings"), run: () => showSettings(true) },
    { label: t("update.check"), run: () => void file.checkUpdate(true) },
    { label: t("about.title"), stays: true, run: () => file.showMenu("about") },
  ];

  const backups: (Item | null)[] = [
    { label: t("back"), stays: true, run: () => file.showMenu("main") },
    null,
    ...file.backups.map((backup) => ({
      label: new Date(backup.savedAt).toLocaleString(locale),
      run: () => void show(file.importBackup(backup.name)),
    })),
  ];

  const dismiss = () => {
    close();
    button.current?.focus();
  };

  const choose = (item: Item) => {
    if (!item.stays) dismiss();
    item.run();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab") return close();
    if (e.key === "Escape") return button.current?.focus();
    menuKeys(e);
  };

  const shortcut = ({ key, shift }: Item) =>
    isMac()
      ? `${shift ? "⇧" : ""}⌘${key}`
      : `Ctrl+${shift ? "Shift+" : ""}${key}`;

  return (
    <>
      <div ref={ref} className={styles.anchor}>
        <button
          ref={button}
          type="button"
          className={styles.button}
          aria-label={t("menu")}
          aria-haspopup="menu"
          aria-expanded={view !== null}
          onClick={() => {
            showSharing(false);
            file.showMenu(view ? null : "main");
          }}
        >
          ☰
        </button>
        <button
          type="button"
          className={styles.button}
          aria-label={t("number.summary")}
          title={t("number.summary")}
          aria-pressed={panel.open}
          onClick={() => change({ summary: { ...panel, open: !panel.open } })}
        >
          Σ
        </button>
        <button
          type="button"
          className={styles.button}
          aria-label={t("buildMode")}
          title={t("buildMode")}
          aria-pressed={building}
          onClick={toggleBuilding}
        >
          <Glyph name="hammer" />
        </button>
        <button
          type="button"
          className={styles.button}
          aria-label={t("optimiser")}
          title={t("optimiser")}
          aria-haspopup="dialog"
          disabled={building || drawing}
          onClick={() => showOptimiser(true)}
        >
          <Glyph name="wand" />
        </button>
        <button
          type="button"
          className={`${styles.button} ${styles.share}`}
          aria-label={`${t("share")}: ${t(`share.${status}`)}`}
          title={t("share")}
          aria-expanded={sharing}
          onClick={() => {
            file.showMenu(null);
            showSharing(!sharing);
          }}
        >
          <Glyph name="share" />
          {(status !== "off" || ended) && (
            <i data-share={ended ? "ended" : status} />
          )}
        </button>
        <button
          type="button"
          className={styles.button}
          aria-label={t("tidy")}
          title={t(pinned ? "tidy.onMap" : "tidy")}
          disabled={!hasNodes || pinned}
          onClick={onTidy}
        >
          <Glyph name="tidy" />
        </button>
        <button
          type="button"
          className={styles.button}
          aria-label={t("worldMap")}
          title={t(level === null ? "worldMap" : "worldMap.top")}
          aria-pressed={worldMap}
          disabled={level !== null}
          onClick={toggleMap}
        >
          <Glyph name="map" />
        </button>
        {pinned && (
          <button
            type="button"
            className={styles.button}
            aria-label={t("worldMap.realistic")}
            title={t("worldMap.realistic")}
            aria-pressed={realisticMap}
            onClick={() => change({ realisticMap: !realisticMap })}
          >
            <Glyph name="landscape" />
          </button>
        )}
        <button
          type="button"
          className={styles.button}
          aria-label={t("draw")}
          title={t("draw.help")}
          aria-pressed={drawing}
          onClick={toggleDrawing}
        >
          <Glyph name="pencil" />
        </button>
        {drawing && (
          <>
            <button
              type="button"
              className={styles.button}
              aria-label={t("draw.undo")}
              title={t("draw.undo")}
              disabled={!drawn}
              onClick={editing.undo}
            >
              <Glyph name="undo" />
            </button>
            <button
              type="button"
              className={styles.button}
              aria-label={t("draw.clear")}
              title={t("draw.clear")}
              disabled={!drawn}
              onClick={() => clear(level)}
            >
              <Glyph name="bin" />
            </button>
          </>
        )}
        {problems && (
          <button
            type="button"
            className={`${styles.button} ${styles.problems}`}
            aria-label={`${t("problems")}: ${problems.all}`}
            title={t("problems")}
            aria-pressed={problems.open}
            onClick={problems.onToggle}
          >
            <span data-level={problems.level}>
              <Glyph name={problems.all ? "alert" : "info"} />
            </span>
            {problems.all > 0 && problems.all}
          </button>
        )}
        {sharing && <SharePanel onVisit={onVisit} />}
        {view === "about" && (
          <div
            role="dialog"
            aria-label={t("about.title")}
            className={styles.about}
          >
            <h2>Satisfactory Designer</h2>
            <p>{t("about.unofficial")}</p>
            <p>{t("about.art")}</p>
            <button type="button" autoFocus onClick={dismiss}>
              {t("close")}
            </button>
          </div>
        )}
        {(view === "main" || view === "backups") && (
          <div
            role="menu"
            aria-label={t(view === "main" ? "menu" : "backups")}
            className={styles.menu}
            onKeyDown={onKeyDown}
          >
            {(view === "main" ? main : backups).map((item, i) =>
              item ? (
                <button
                  key={i}
                  type="button"
                  role={
                    item.checked === undefined ? "menuitem" : "menuitemcheckbox"
                  }
                  aria-checked={item.checked}
                  className="ghost"
                  disabled={item.disabled}
                  aria-keyshortcuts={
                    item.key &&
                    `${isMac() ? "Meta" : "Control"}+${item.shift ? "Shift+" : ""}${item.key}`
                  }
                  onClick={() => choose(item)}
                >
                  {item.label}
                  {item.checked && <Glyph name="tick" />}
                  {item.key && (
                    <span aria-hidden className={styles.key}>
                      {shortcut(item)}
                    </span>
                  )}
                </button>
              ) : (
                <hr key={i} />
              ),
            )}
            {view === "backups" && !file.backups.length && (
              <p className={styles.empty}>{t("noBackups")}</p>
            )}
          </div>
        )}
      </div>
      {file.notice && (
        <div
          role={file.notice.update ? "status" : "alert"}
          className={`${styles.notice} ${file.notice.remarks || file.notice.update ? styles.info : ""}`}
        >
          <p>{file.notice.message}</p>
          {!!file.notice.remarks?.length && (
            <ul className={styles.remarks}>
              {file.notice.remarks.map(({ code, detail, count }) => (
                <li key={`${code}:${detail}`}>
                  {t(`import.${code}`)}: {detail}
                  {count > 1 && ` (×${count})`}
                </li>
              ))}
            </ul>
          )}
          {file.notice.offerBackups && (
            <button type="button" onClick={() => file.showMenu("backups")}>
              {t("showBackups")}
            </button>
          )}
          {file.notice.update === "available" && (
            <button type="button" onClick={() => void file.openRelease()}>
              {t("update.open")}
            </button>
          )}
          <button type="button" onClick={() => file.notify(null)}>
            {t("dismiss")}
          </button>
        </div>
      )}
    </>
  );
}
