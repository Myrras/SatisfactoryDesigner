import {
  useEffect,
  useLayoutEffect,
  type CSSProperties,
  type ReactNode,
} from "react";

import { useT, type Key } from "../lib/i18n";
import { menuKeys } from "./menuKeys";
import { useDismiss } from "./useDismiss";
import styles from "./NodeMenu.module.css";

export interface NodeMenuItem {
  label: Key;
  help?: Key;
  danger?: boolean;
  run: () => void;
}

export default function NodeMenu({
  at,
  label: name = "machine",
  title,
  items,
  onClose,
  children,
}: {
  at: { x: number; y: number };
  /** What the menu is about. */
  label?: Key;
  /** Of the panel with `children`. */
  title?: string;
  items: NodeMenuItem[];
  onClose: () => void;
  /** Settings above the items, which makes it a panel. */
  children?: ReactNode;
}) {
  const ref = useDismiss<HTMLDivElement>(onClose);
  const t = useT();
  // How tall it is, to keep it on the canvas.
  useLayoutEffect(() => {
    const menu = ref.current!;
    menu.style.setProperty("--h", `${menu.offsetHeight}px`);
  });
  // Without an item to start on, the panel itself takes the keys.
  useEffect(() => {
    const menu = ref.current!;
    if (!menu.contains(document.activeElement)) menu.focus();
  }, [ref]);
  const actions = items.map(({ label, help, danger, run }, i) => (
    <button
      key={label}
      // Not on Delete in a panel, where Enter is meant for a setting.
      autoFocus={i === 0 && !(children && danger)}
      type="button"
      role="menuitem"
      className={danger ? "danger" : "ghost"}
      title={help && t(help)}
      onClick={() => {
        onClose();
        run();
      }}
    >
      {t(label)}
    </button>
  ));
  const menu = { role: "menu", "aria-label": t(name), onKeyDown: menuKeys };
  return (
    <div
      ref={ref}
      tabIndex={-1}
      className={`${styles.menu} ${children ? styles.panel : ""}`}
      style={{ "--x": `${at.x}px`, "--y": `${at.y}px` } as CSSProperties}
      {...(children ? { role: "dialog", "aria-label": title } : menu)}
    >
      {children}
      {children ? <div {...menu}>{actions}</div> : actions}
    </div>
  );
}
