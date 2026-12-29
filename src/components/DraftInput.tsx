import { useState, type InputHTMLAttributes } from "react";

import { usePlanStore } from "../state/planStore";

/**
 * A text field that hands on only what is valid, and keeps the rest to itself
 * until it is left. Leaving it ends the undo step.
 */
export default function DraftInput({
  value,
  valid,
  onValue,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  value: string;
  valid: (text: string) => boolean;
  onValue: (text: string) => void;
}) {
  const endGroup = usePlanStore((s) => s.endGroup);
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value;
  return (
    <input
      {...props}
      value={text}
      aria-invalid={draft !== null && !valid(draft)}
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => {
        setDraft(e.target.value);
        if (valid(e.target.value)) onValue(e.target.value);
      }}
      onBlur={() => {
        setDraft(null);
        endGroup();
      }}
    />
  );
}
