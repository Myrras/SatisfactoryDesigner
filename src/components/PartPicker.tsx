import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";

import { useT } from "../lib/i18n";
import { iconSrc } from "../lib/icons";
import { usePart } from "./usePart";
import styles from "./PartPicker.module.css";

/** A field to look up a part, with a list of what matches under it. */
export default function PartPicker({
  label,
  iconDir,
  parts,
  onChoose,
}: {
  label: string;
  iconDir: string;
  parts: string[];
  onChoose: (part: string) => void;
}) {
  const t = useT();
  const { name, icon } = usePart();
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  /** The one that Enter chooses. */
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  const needle = query.trim().toLowerCase();
  const starts = (part: string) => name(part).toLowerCase().startsWith(needle);
  // By the English name too, as in the list of recipes.
  const shown = parts
    .filter((part) =>
      [part, name(part)].some((text) => text.toLowerCase().includes(needle)),
    )
    // Rocket Fuel before Packaged Rocket Fuel.
    .sort(
      (a, b) =>
        Number(starts(b)) - Number(starts(a)) || name(a).localeCompare(name(b)),
    );

  useEffect(() => {
    if (open)
      list.current?.children[at]?.scrollIntoView?.({ block: "nearest" });
  }, [open, at]);

  const look = (text: string) => {
    setQuery(text);
    setAt(0);
    setOpen(true);
  };
  const choose = (part: string) => {
    look("");
    setOpen(false);
    onChoose(part);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      setOpen(true);
      if (open && shown.length)
        setAt((at + step + shown.length) % shown.length);
    } else if (e.key === "Enter") {
      // Never the button of the form.
      e.preventDefault();
      if (open && shown[at]) choose(shown[at]);
    } else if (e.key === "Escape" && open) {
      // Only the list, and not the dialog that it is in. A search field would clear
      // itself too, and that opens the list again.
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className={styles.picker}>
      <input
        type="search"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[at] ? `${id}-${at}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={`${label}…`}
        value={query}
        onChange={(e) => look(e.target.value)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {open && (
        <ul
          ref={list}
          id={id}
          role="listbox"
          aria-label={label}
          // The field keeps the focus, also while scrolling with the bar.
          onMouseDown={(e) => e.preventDefault()}
        >
          {shown.map((part, i) => (
            <li
              key={part}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === at}
              onClick={() => choose(part)}
            >
              <img src={iconSrc(iconDir, icon(part))} alt="" loading="lazy" />
              {name(part)}
            </li>
          ))}
          {!shown.length && (
            <li role="presentation" className={styles.none}>
              {t("noParts")}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
