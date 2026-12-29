/** Exact fractions, as the backend computes with. None of them is negative. */

import { isValidLimit } from "../plan/operations";

export interface Fraction {
  n: bigint;
  /** Above 0, and without a divisor shared with `n`. */
  d: bigint;
}

export function fraction(n: bigint, d = 1n): Fraction {
  let [a, b] = [n, d];
  while (b) [a, b] = [b, a % b];
  return a > 1n ? { n: n / a, d: d / a } : { n, d };
}

export const ONE = fraction(1n);

export const add = (a: Fraction, b: Fraction) =>
  fraction(a.n * b.d + b.n * a.d, a.d * b.d);
export const mul = (a: Fraction, b: Fraction) => fraction(a.n * b.n, a.d * b.d);
/** `b` must not be 0. */
export const div = (a: Fraction, b: Fraction) => fraction(a.n * b.d, a.d * b.n);
export const same = (a: Fraction, b: Fraction) => a.n === b.n && a.d === b.d;
export const floor = ({ n, d }: Fraction) => n / d;
export const ceil = ({ n, d }: Fraction) => (n + d - 1n) / d;

/** `"5"` or `"5/3"`, which the typed fields take too. */
export const text = ({ n, d }: Fraction) => (d === 1n ? `${n}` : `${n}/${d}`);

function decimal(typed: string): Fraction {
  const [whole, decimals = ""] = typed.trim().split(".");
  return fraction(
    BigInt(`${whole || 0}${decimals}`),
    10n ** BigInt(decimals.length),
  );
}

/** A number as typed or as the backend writes it, `null` for anything else. */
export function parse(typed: string | null | undefined): Fraction | null {
  const trimmed = typed?.trim();
  if (!trimmed || !isValidLimit(trimmed)) return null;
  const mixed = /^(\d+)\s+(\d+\s*\/\s*\d+)$/.exec(trimmed);
  if (mixed) return add(decimal(mixed[1]), parse(mixed[2])!);
  const [top, bottom = "1"] = trimmed.split("/");
  return div(decimal(top), decimal(bottom));
}
