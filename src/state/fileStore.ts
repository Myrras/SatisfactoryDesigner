import { create } from "zustand";

import {
  backupList,
  backupRead,
  pictureExport,
  planExport,
  planImport,
  planLoad,
  planSave,
  planSync,
  mapMakerOpen,
  releaseOpen,
  toIpcError,
} from "../ipc/commands";
import type { Backup, IpcError, Remark } from "../ipc/types";
import { t } from "../lib/i18n";
import { logErr } from "../lib/log";
import { checkUpdate } from "../lib/update";
import { emptyPlan } from "../plan/operations";
import type { Plan } from "../plan/types";
import { MOVE, usePlanStore, type PlanState } from "./planStore";
import { useSettingsStore } from "./settingsStore";

type MenuView = "main" | "backups" | "about" | null;

interface FileState {
  opening: boolean;
  /** The current file was read. Only then may anything be written. */
  ready: boolean;
  loadError: IpcError | null;
  /** The plan the current file holds. */
  saved: Plan;
  notice: {
    message: string;
    offerBackups?: boolean;
    /** Set for the summary of an import, which is no error. */
    remarks?: Remark[];
    /** What the app says about updates, which is no error either. */
    update?: "newest" | "available";
  } | null;
  menu: MenuView;
  backups: Backup[];
  open: () => Promise<void>;
  save: () => Promise<void>;
  /** Left out it is the open plan. */
  exportFile: (plan?: Plan) => Promise<void>;
  /** A picture is being made or saved: one at a time. */
  picturing: boolean;
  /** Saves the PNG that `draw` makes. */
  exportPicture: (draw: () => Promise<Blob>) => Promise<void>;
  /** Both resolve to whether the plan was replaced. */
  importFile: () => Promise<boolean>;
  importBackup: (name: string) => Promise<boolean>;
  /** Unless it was `asked` for, it only speaks up for a newer version. */
  checkUpdate: (asked: boolean) => Promise<void>;
  openRelease: () => Promise<void>;
  /** The website of who made the realistic map. */
  openMapMaker: () => Promise<void>;
  showMenu: (menu: MenuView) => void;
  /** Show an error, or with `null` dismiss it. */
  notify: (message: string | null) => void;
}

/** How much came in. */
function summary({ nodes }: Plan) {
  const outposts = nodes.filter((n) => n.kind.type === "outpost").length;
  const machines = nodes.length - outposts;
  return `${t("import.done")}: ${machines} ${t("import.machines")}, ${outposts} ${t("import.outposts")}`;
}

/** What is wrong with a file in our own words, else as the system says it. */
function why({ kind, message = "" }: { kind: string; message?: string }) {
  const key = `error.${kind}`;
  const text = t(key);
  return text === key ? message : text;
}

export const useFileStore = create<FileState>((set, get) => {
  const fail = (what: string, error: unknown) => {
    const e = toIpcError(error);
    logErr(what, e.message);
    set({ notice: { message: `${what}: ${why(e)}` } });
  };

  /** Importing is a change like any other, so it can be undone. */
  const replace = async (
    read: () => Promise<Plan | null>,
    notice: (plan: Plan) => FileState["notice"] = () => null,
  ) => {
    try {
      const plan = await read();
      if (!plan) return false;
      usePlanStore.getState().update(() => plan);
      set({ notice: notice(plan) });
      return true;
    } catch (e) {
      fail(t("import.failed"), e);
      return false;
    }
  };

  return {
    opening: false,
    ready: false,
    loadError: null,
    saved: emptyPlan,
    notice: null,
    menu: null,
    backups: [],
    picturing: false,

    open: async () => {
      // Once only: a second read would not see the damaged file again.
      if (get().opening) return;
      set({ opening: true });
      try {
        const { plan, damaged } = await planLoad();
        const saved = plan ?? emptyPlan;
        usePlanStore.getState().reset(saved);
        const notice = damaged && {
          message: `${t("damaged")} ${why(damaged)} ${t("keptAs")} ${damaged.keptAs}`,
          offerBackups: true,
        };
        set({ ready: true, saved, notice });
      } catch (e) {
        const error = toIpcError(e);
        logErr("plan_load", error.message);
        set({
          loadError: {
            ...error,
            message: `${t("openFailed")}: ${why(error)}`,
          },
        });
      }
    },

    save: async () => {
      const { plan, shared } = usePlanStore.getState();
      if (!get().ready || shared?.guest || plan === get().saved) return;
      try {
        await planSave(plan);
        set({ saved: plan });
      } catch (e) {
        fail(t("saveFailed"), e);
      }
    },

    exportFile: async (plan = usePlanStore.getState().plan) => {
      try {
        await planExport(plan);
      } catch (e) {
        fail(t("exportFailed"), e);
      }
    },

    exportPicture: async (draw) => {
      if (get().picturing) return;
      set({ picturing: true });
      try {
        const png = await (await draw()).arrayBuffer();
        await pictureExport(new Uint8Array(png));
      } catch (e) {
        fail(t("exportFailed"), e);
      } finally {
        set({ picturing: false });
      }
    },

    importFile: () => {
      let remarks: Remark[] = [];
      return replace(
        async () => {
          const imported = await planImport();
          remarks = imported?.remarks ?? [];
          return imported?.plan ?? null;
        },
        (plan) => ({ message: summary(plan), remarks }),
      );
    },
    importBackup: (name) => replace(() => backupRead(name)),

    checkUpdate: async (asked) => {
      try {
        const { current, newer } = await checkUpdate();
        // Nothing on the screen makes way for what nobody asked for.
        if (!asked && (!newer || get().notice)) return;
        const text = t(newer ? "update.available" : "update.newest");
        set({
          notice: {
            message: text
              .replace("{current}", current)
              .replace("{newer}", newer ?? ""),
            update: newer ? "available" : "newest",
          },
        });
      } catch (e) {
        if (asked) fail(t("update.failed"), e);
      }
    },
    openRelease: async () => {
      try {
        await releaseOpen();
        set({ notice: null });
      } catch (e) {
        fail(t("update.openFailed"), e);
      }
    },
    openMapMaker: () =>
      mapMakerOpen().catch((e: unknown) => fail(t("worldMap.openFailed"), e)),

    showMenu: (menu) => {
      if (menu === get().menu) return;
      set({ menu });
      if (!menu) return;
      backupList().then(
        (backups) => set({ backups }),
        (e: unknown) => fail(t("backupsFailed"), e),
      );
    },

    notify: (message) => set({ notice: message ? { message } : null }),
  };
});

/**
 * Tell the backend each change, so it can write the last one when the app
 * closes, and save now and then. Returns how to stop.
 */
export function keepSaved(): () => void {
  let sent = useFileStore.getState().saved;
  const send = ({ plan, group, shared }: PlanState) => {
    // A drag is sent once, when it ends.
    if (plan === sent || group === MOVE || shared?.guest) return;
    sent = plan;
    planSync(plan).catch((e: unknown) => {
      const { message } = toIpcError(e);
      logErr("plan_sync", message);
      useFileStore.getState().notify(`${t("saveFailed")}: ${message}`);
    });
  };
  const stop = usePlanStore.subscribe(send);
  send(usePlanStore.getState());
  let timer: ReturnType<typeof setInterval> | undefined;
  const schedule = () => {
    clearInterval(timer);
    const { autosave, autosaveMinutes } = useSettingsStore.getState().settings;
    if (!autosave) return;
    timer = setInterval(
      () => void useFileStore.getState().save(),
      autosaveMinutes * 60 * 1000,
    );
  };
  schedule();
  const stopSchedule = useSettingsStore.subscribe(({ settings }, old) => {
    if (
      settings.autosave !== old.settings.autosave ||
      settings.autosaveMinutes !== old.settings.autosaveMinutes
    ) {
      schedule();
    }
  });
  return () => {
    stop();
    stopSchedule();
    clearInterval(timer);
  };
}
