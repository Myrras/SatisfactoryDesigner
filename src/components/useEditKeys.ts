import { useEffect, useRef } from "react";

import { onEditMenu } from "../ipc/commands";

export interface EditActions {
  undo: () => void;
  redo: () => void;
  selectAll: () => void;
  /** The clipboard text of the selection, `null` if nothing is selected. */
  copy: () => string | null;
  remove: () => void;
  paste: (text: string) => void;
  save: () => void;
  /** Escape while nothing is open. */
  leave: () => void;
}

export const isMac = () => navigator.platform.startsWith("Mac");

const within = (target: EventTarget | null, selector: string) =>
  target instanceof Element && !!target.closest(selector);

/** Where keys and the clipboard keep their normal meaning. */
const inField = (target: EventTarget | null) =>
  within(target, "input, textarea, [contenteditable]");

const POPUP = "[role=dialog], [role=menu]";
/** Also anywhere at all while a dialog covers the canvas. */
const inPopup = (target: EventTarget | null) =>
  within(target, POPUP) || !!document.querySelector("[aria-modal=true]");

/** Copying is about the machines, not about some text. */
const forCanvas = (target: EventTarget | null) =>
  !inField(target) && !inPopup(target) && !String(window.getSelection());

/**
 * Keyboard and clipboard editing of the canvas.
 *
 * macOS: the webview hands a key to the page first and to the Edit menu only if
 * the page lets it pass. So `preventDefault` keeps Cmd+Z and Cmd+A for the
 * canvas, while Cmd+X/C/V must pass: the menu item then fires the DOM event.
 * All of that menu but Paste is ours and comes in as an event.
 */
export function useEditKeys(actions: EditActions) {
  const current = useRef(actions);
  useEffect(() => {
    current.current = actions;
  });

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // An open popup or field takes this one; they may be closed by now.
        const busy = inField(e.target) || inPopup(e.target);
        if (!busy && !document.querySelector(POPUP)) current.current.leave();
        return;
      }
      const mod = isMac() ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (!mod || e.altKey) return;
      const { undo, redo, selectAll, save } = current.current;
      const key = e.key.toLowerCase();
      // Saving has no meaning of its own in a text field, so it works there too.
      if (key === "s" && !e.shiftKey) {
        e.preventDefault();
        return save();
      }
      if (inField(e.target)) return;
      // With nothing to copy the webview would empty the clipboard.
      if ((key === "c" || key === "x") && forCanvas(e.target)) {
        if (current.current.copy() === null) e.preventDefault();
        return;
      }
      let action;
      if (key === "z") action = e.shiftKey ? redo : undo;
      else if (key === "y" && !e.shiftKey) action = redo;
      else if (key === "a" && !e.shiftKey) action = selectAll;
      if (!action) return;
      e.preventDefault();
      if (!inPopup(e.target)) action();
    };

    const onCopy = (e: ClipboardEvent) => {
      const text = forCanvas(e.target) && current.current.copy();
      if (!text) return;
      e.preventDefault();
      e.clipboardData?.setData("text/plain", text);
      if (e.type === "cut") current.current.remove();
    };

    const stopMenu = onEditMenu((action) => {
      const target = document.activeElement;
      // What the system's own menu items do.
      if (inField(target)) document.execCommand(action);
      else if (action === "copy" || action === "cut") {
        const machines = forCanvas(target);
        // With nothing to copy the webview would empty the clipboard.
        if (
          machines
            ? current.current.copy() === null
            : !String(window.getSelection())
        )
          return;
        // WebKit refuses "cut" outside a field.
        const copied = document.execCommand("copy");
        if (copied && machines && action === "cut") current.current.remove();
      } else if (!inPopup(target)) current.current[action]();
    });

    const onPaste = (e: ClipboardEvent) => {
      if (!forCanvas(e.target)) return;
      e.preventDefault();
      current.current.paste(e.clipboardData?.getData("text/plain") ?? "");
    };

    const listening = new AbortController();
    const options = { signal: listening.signal };
    document.addEventListener("keydown", onKeyDown, options);
    document.addEventListener("copy", onCopy, options);
    document.addEventListener("cut", onCopy, options);
    document.addEventListener("paste", onPaste, options);
    return () => {
      stopMenu();
      listening.abort();
    };
  }, []);
}
