import { useState } from "react";

import type { IpcError } from "../ipc/types";
import { useT } from "../lib/i18n";
import { dateLocale } from "../lib/language";
import { useRecipeStore } from "../state/recipeStore";
import { useSettingsStore } from "../state/settingsStore";
import { useShareStore } from "../state/shareStore";
import styles from "./Settings.module.css";

/** Which game data are in use, and how to take them from the own game. */
export default function GameData() {
  const t = useT();
  const language = useSettingsStore((s) => s.language);
  const sharing = useShareStore((s) => s.status !== "off");
  const { list, change } = useRecipeStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<IpcError | null>(null);
  if (!list) return null;
  const { gameData } = list;

  const run = async (to: "own" | "builtIn") => {
    setBusy(true);
    setError(null);
    setError(await change(to));
    setBusy(false);
  };
  const reason = error?.kind === "docs" ? "gameData.docs" : "gameData.failed";

  return (
    <section aria-labelledby="settings-game-data">
      <h2 id="settings-game-data">{t("gameData")}</h2>
      <p role="status">
        {gameData.source === "own"
          ? t("gameData.own").replace(
              "{date}",
              new Date(gameData.loadedAt).toLocaleString(dateLocale(language)),
            )
          : t(`gameData.${gameData.source}`)}
      </p>
      <p>{t("gameData.help")}</p>
      {sharing && <p>{t("gameData.sharing")}</p>}
      <div className={styles.apply}>
        <button
          type="button"
          disabled={busy || sharing}
          onClick={() => void run("own")}
        >
          {t("gameData.load")}
        </button>
        <button
          type="button"
          disabled={busy || sharing || gameData.source === "builtIn"}
          onClick={() => void run("builtIn")}
        >
          {t("gameData.reset")}
        </button>
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {t(reason)} ({error.message})
        </p>
      )}
    </section>
  );
}
