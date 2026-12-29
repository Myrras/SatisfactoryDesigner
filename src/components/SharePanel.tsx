import { useState } from "react";

import { useT } from "../lib/i18n";
import { useFileStore } from "../state/fileStore";
import { outpostsTo } from "../plan/operations";
import { usePlanStore } from "../state/planStore";
import { usePlayers, useShareStore } from "../state/shareStore";
import Glyph from "./Glyph";
import styles from "./SharePanel.module.css";

/** Share the factory, or join a friend's, and how that goes. */
export default function SharePanel({ onVisit }: { onVisit: () => void }) {
  const t = useT();
  const { status, invite, reason, copy, blind, start, join, stop } =
    useShareStore();
  const level = useShareStore((s) => s.friend?.level);
  const place = usePlanStore((s) => {
    const way = outpostsTo(s.plan.nodes, level ?? null).map(({ kind }) =>
      kind.type === "outpost" ? kind.title : "",
    );
    return [t("factory"), ...way.map((title) => title || t("Outpost"))].join(
      " / ",
    );
  });
  const player = usePlayers().friend;
  const guest = usePlanStore((s) => !!s.shared?.guest);
  const [given, setGiven] = useState("");
  const [copied, setCopied] = useState(false);

  const copyCode = () =>
    navigator.clipboard.writeText(invite!.code).then(
      () => setCopied(true),
      () => useFileStore.getState().notify(t("clipboardWrite")),
    );

  return (
    <div role="dialog" aria-label={t("share")} className={styles.panel}>
      <div role="status">
        {reason && (
          <p className={styles.reason}>
            <Glyph name="info" />
            <span>{t(`share.${reason}`)}</span>
          </p>
        )}
        {status !== "off" && (
          <p className={styles.status}>
            <i data-share={status} />
            <span>
              {t(`share.${status}`)}
              {level !== undefined && (
                <small>
                  {t("friendAt")}: {place}
                </small>
              )}
            </span>
          </p>
        )}
        {status === "connected" && blind && (
          <p className={styles.reason}>
            <Glyph name="alert" />
            <span>{t("draw.unseen")}</span>
          </p>
        )}
      </div>
      {level !== undefined && (
        <section>
          <button type="button" onClick={onVisit}>
            <i className={styles.player} data-player={player} />
            {t("goToFriend")}
          </button>
        </section>
      )}
      {copy && (
        <section>
          <button
            type="button"
            onClick={() => void useFileStore.getState().exportFile(copy)}
          >
            <Glyph name="save" />
            {t("share.keep")}…
          </button>
        </section>
      )}
      {invite && status !== "connected" && (
        <section>
          <label htmlFor="share-code">{t("share.code")}</label>
          <div className={styles.row}>
            <input
              id="share-code"
              readOnly
              value={invite.code}
              onFocus={(e) => e.target.select()}
            />
            <button type="button" onClick={() => void copyCode()}>
              <Glyph name={copied ? "tick" : "copy"} />
              {t(copied ? "copied" : "edit.copy")}
            </button>
          </div>
          <p>{t("share.codeHelp")}</p>
          {invite.local && (
            <p className={styles.warning}>
              <Glyph name="alert" />
              <span>{t("share.local")}</span>
            </p>
          )}
        </section>
      )}
      {guest && <p>{t("share.guestHelp")}</p>}
      {status !== "off" ? (
        <button type="button" className="danger" onClick={stop}>
          <Glyph name="cross" />
          {t(guest ? "leave" : invite ? "share.stop" : "cancel")}
        </button>
      ) : (
        <>
          <section>
            <h2>{t("share.startTitle")}</h2>
            <p>{t("share.startHelp")}</p>
            <button type="button" onClick={() => void start()}>
              <Glyph name="share" />
              {t("share.start")}
            </button>
          </section>
          <section>
            <h2>{t("share.joinTitle")}</h2>
            <p id="share-join-help">{t("share.joinHelp")}</p>
            <form
              className={styles.row}
              onSubmit={(e) => {
                e.preventDefault();
                if (given.trim()) void join(given);
              }}
            >
              <input
                aria-label={t("share.code")}
                aria-describedby="share-join-help"
                placeholder={t("share.code")}
                autoComplete="off"
                spellCheck={false}
                value={given}
                onChange={(e) => setGiven(e.target.value)}
              />
              <button type="submit" disabled={!given.trim()}>
                {t("join")}
              </button>
            </form>
          </section>
          <p className={styles.privacy}>{t("share.privacy")}</p>
        </>
      )}
    </div>
  );
}
