import { create } from "zustand";

import { recipeList, toIpcError } from "../ipc/commands";
import type { IpcError, RecipeList } from "../ipc/types";
import { logErr } from "../lib/log";

interface RecipeState {
  list: RecipeList | null;
  error: IpcError | null;
  load: () => Promise<void>;
}

export const useRecipeStore = create<RecipeState>((set) => ({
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
}));
