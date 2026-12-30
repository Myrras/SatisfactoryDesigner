/** Electricity as a product of the optimiser, in MW and not per minute. */

const POWER = "power";

/** From any fuel, or with `:` and its name after it from only that. */
export const powerFrom = (fuel?: string) => (fuel ? `${POWER}:${fuel}` : POWER);

/** The fuel, `""` for any, and `null` for what is a part. */
export function fuelOf(product: string): string | null {
  if (product === POWER) return "";
  return product.startsWith(`${POWER}:`)
    ? product.slice(POWER.length + 1)
    : null;
}

export const isPower = (product: string) => fuelOf(product) !== null;
