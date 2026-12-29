import { useEffect, useRef } from "react";

/** Close a popup on Escape or a pointer press outside it. */
export function useDismiss<T extends HTMLElement>(onClose: (e: Event) => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose(e);
    const onPointer = (e: PointerEvent) =>
      !ref.current?.contains(e.target as Node) && onClose(e);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer, true);
    };
  }, [onClose]);
  return ref;
}
