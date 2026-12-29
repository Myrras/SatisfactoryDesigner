import { create } from "zustand";

import {
  gameDataLoad,
  gameDataReset,
  recipeList,
  toIpcError,
} from "../ipc/commands";
import type { IpcError, RecipeList } from "../ipc/types";
import { logErr } from "../lib/log";

interface RecipeState {
  list: RecipeList | null;
  error: IpcError | null;
  load: () => Promise<void>;
  /** Other game data are being loaded. Sharing waits for them. */
  changing: boolean;
  /** Use other game data. Resolves to why that failed, if it did. */
  change: (to: "own" | "builtIn") => Promise<IpcError | null>;
}

export const useRecipeStore = create<RecipeState>((set, get) => ({
  list: null,
  error: null,
  load: async () => {
    try {
      set({ list: await recipeList(), error: null });
    } catch (e) {
      const error = toIpcError(e);
      logErr("recipe_list", error.message);
      set({ error });
    }
  },
  changing: false,
  change: async (to) => {
    if (get().changing) return null;
    set({ changing: true });
    try {
      const list = await (to === "own" ? gameDataLoad() : gameDataReset());
      if (list) set({ list });
      return null;
    } catch (e) {
      const error = toIpcError(e);
      // The message can quote the file, so it stays out of the log.
      logErr("game_data", error.kind);
      return error;
    } finally {
      set({ changing: false });
    }
  },
}));
