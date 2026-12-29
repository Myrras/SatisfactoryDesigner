import { expect, test } from "vitest";

import { CLOCK, formatAmount, formatHonest } from "./amount";

test("shows at most two decimals", () => {
  const cases = {
    "30": "30",
    "75/2": "37.5",
    "50/3": "16.67",
    "25/12": "2.08",
    "1/200": "0.01",
    "101/100": "1.01",
    "1999/1000": "2",
    "1600": "1,600",
    "2469135/2": "1,234,567.5",
  };
  for (const [amount, shown] of Object.entries(cases)) {
    expect(formatAmount(amount)).toBe(shown);
  }
});

const decimal = (
  decimals: number,
  rounding: "nearest" | "up" | "down" = "nearest",
) => ({ style: "decimal" as const, decimals, rounding });

test("rounds to the chosen digits in every mode", () => {
  // amount, digits, nearest, up, down
  const cases: [string, number, string, string, string][] = [
    ["2/3", 2, "0.67", "0.67", "0.66"],
    ["1/3", 2, "0.33", "0.34", "0.33"],
    ["5/2", 0, "3", "3", "2"],
    ["-5/2", 0, "-3", "-3", "-2"],
    ["-1/3", 0, "0", "-1", "0"],
    ["3/1", 4, "3", "3", "3"],
    ["5/4", 2, "1.25", "1.25", "1.25"],
    ["1999/1000", 2, "2", "2", "1.99"],
    ["1/3", 10, "0.3333333333", "0.3333333334", "0.3333333333"],
  ];
  for (const [amount, digits, nearest, up, down] of cases) {
    expect([
      formatAmount(amount, decimal(digits, "nearest")),
      formatAmount(amount, decimal(digits, "up")),
      formatAmount(amount, decimal(digits, "down")),
    ]).toEqual([nearest, up, down]);
  }
});

test("keeps every digit of a number too big for a float", () => {
  expect(formatAmount("123456789012345678901234567/100", decimal(2))).toBe(
    "1,234,567,890,123,456,789,012,345.67",
  );
});

test("takes the decimals of inexact power", () => {
  expect(formatAmount("13431.002465", decimal(2))).toBe("13,431");
  expect(formatAmount("-0.5", decimal(0))).toBe("-1");
  expect(formatAmount("1.599998996", decimal(3))).toBe("1.6");
});

test("shows the exact fraction", () => {
  const fraction = { ...decimal(2), style: "fraction" as const };
  expect(formatAmount("-50/3", fraction)).toBe("-50/3");
  expect(formatAmount("30/1", fraction)).toBe("30");
});

test("says when a number is rounded", () => {
  expect(formatHonest("75/2")).toBe("37.5");
  expect(formatHonest("50/3")).toBe("≈16.67");
  expect(formatHonest("1600")).toBe("1,600");
  expect(formatHonest("-50/3")).toBe("≈-16.67");
  // A clock speed as exact as the game takes it, and never too low.
  expect(formatHonest("100/3", CLOCK)).toBe("≈33.3334");
  expect(formatHonest("1375/20", CLOCK)).toBe("68.75");
  expect(formatHonest("50/3", { ...CLOCK, style: "fraction" })).toBe("50/3");
});
