import { useEffect, useId, useRef, useState } from "react";
import { useViewportStore } from "@xyflow/react";
import { createPortal } from "react-dom";

import type { Level } from "../plan/problems";
import Glyph from "./Glyph";
import styles from "./ProblemMark.module.css";

/** Of a node: what is wrong with it, or in it. */
export interface Marked {
  level: Level;
  texts: { title: string; help: string }[];
  /** How many problems an outpost has inside. */
  inside?: number;
}

/** The messages beside the mark, over everything on the canvas. */
function Message({
  mark,
  id,
  texts,
  onClose,
}: {
  mark: DOMRect;
  id: string;
  texts: Marked["texts"];
  onClose: () => void;
}) {
  const view = useViewportStore((s) => s.transform);
  const opened = useRef(view);
  useEffect(() => {
    // The mark moved away from under it.
    if (view !== opened.current) onClose();
  }, [view, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Or it would leave the outpost too.
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  // Off the machine if there is room.
  const above = mark.top > 180;
  return createPortal(
    <div
      id={id}
      role="tooltip"
      className={styles.message}
      style={{
        left: `min(${mark.left}px, 100vw - var(--w))`,
        [above ? "bottom" : "top"]: above
          ? window.innerHeight - mark.top
          : mark.bottom,
      }}
    >
      <div>
        {texts.map(({ title, help }) => (
          <p key={title + help}>
            <b>{title}</b>
            {help}
          </p>
        ))}
      </div>
    </div>,
    document.body,
  );
}

/** Says what is wrong with a node when it is pointed at, clicked or focused. */
export default function ProblemMark({ level, texts, inside }: Marked) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const [mark, setMark] = useState<DOMRect | null>(null);
  const open = () => setMark(button.current!.getBoundingClientRect());
  const close = useRef(() => setMark(null)).current;
  return (
    <span
      className={styles.anchor}
      data-editing
      onMouseEnter={open}
      onMouseLeave={() => document.activeElement !== button.current && close()}
    >
      <button
        ref={button}
        type="button"
        className={`nodrag nopan ${styles.mark}`}
        data-level={level}
        aria-label={texts.map((x) => `${x.title}. ${x.help}`).join(" ")}
        aria-describedby={mark ? id : undefined}
        // WebKit does not focus a button that is clicked.
        onClick={(e) => {
          e.currentTarget.focus();
          open();
        }}
        onFocus={open}
        onBlur={close}
      >
        {inside ?? <Glyph name={level === "info" ? "info" : "alert"} />}
      </button>
      {mark && <Message mark={mark} id={id} texts={texts} onClose={close} />}
    </span>
  );
}
