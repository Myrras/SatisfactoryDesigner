import type { NumberFormat } from "../ipc/types";
import * as q from "./fraction";

export const TWO_DECIMALS: NumberFormat = {
  style: "decimal",
  decimals: 2,
  rounding: "nearest",
};

/** A float, for what needs no exact number: sorting, and how fast lines run. */
export const approximate = (amount: string) => {
  const [top, bottom = "1"] = amount.split("/");
  return Number(top) / Number(bottom);
};

/**
 * An exact `"n/d"` fraction as the fraction itself, or as a decimal with a
 * thousands separator. Inexact power comes as a decimal such as `"13.4"`.
 * Rounding works on the size of the number, so a negative one mirrors its
 * positive: `nearest` rounds half away from zero, `up` away from zero, `down`
 * cuts off.
 */
export function formatAmount(
  amount: string,
  { style, decimals, rounding }: NumberFormat = TWO_DECIMALS,
): string {
  const [top, bottom = "1"] = amount.split("/");
  if (style === "fraction") return bottom === "1" ? top : amount;

  const [integer, places = ""] = top.split(".");
  const n = BigInt(integer + places);
  const d = BigInt(bottom) * 10n ** BigInt(places.length);
  const scale = 10n ** BigInt(decimals);
  const scaled = (n < 0n ? -n : n) * scale;
  const rest = scaled % d;
  const more =
    rounding === "nearest" ? rest * 2n >= d : rounding === "up" && rest > 0n;
  const units = scaled / d + (more ? 1n : 0n);

  const fraction = decimals
    ? String(units % scale)
        .padStart(decimals, "0")
        .replace(/0+$/, "")
    : "";
  const sign = n < 0n && units ? "-" : "";
  const whole = (units / scale).toLocaleString("en-US");
  return `${sign}${whole}${fraction && `.${fraction}`}`;
}

/** Whether the text of an amount is not exactly it. */
export function isRounded(amount: string, format?: NumberFormat): boolean {
  // Fractions have no sign: compare the sizes.
  const size = (text: string) => q.parse(text.replace(/^-|,/g, ""));
  const shown = size(formatAmount(amount, format));
  return !shown || !q.same(size(amount)!, shown);
}

/** With `≈` in front if it is rounded, for what is built after it. */
export const formatHonest = (amount: string, format?: NumberFormat) =>
  `${isRounded(amount, format) ? "≈" : ""}${formatAmount(amount, format)}`;

/** As exact as the game takes a clock speed. Up: never too slow. */
export const CLOCK: NumberFormat = {
  style: "decimal",
  decimals: 4,
  rounding: "up",
};
