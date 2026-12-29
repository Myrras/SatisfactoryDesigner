import { cleanup, render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import type { ToBuild } from "../plan/build";
import BuildInfo from "./BuildInfo";

const nothing: ToBuild = { takes: [], gives: [], most: false };

test("rounds the clock speed up, also from afar", () => {
  const build = { ...nothing, count: "1", clock: "100/3" };
  render(<BuildInfo iconDir="/" build={build} narrow={false} />);
  expect(screen.getByText("≈33.3334%")).toBeInTheDocument();
  expect(screen.getByText("≈33.4%")).toBeInTheDocument();
});

test("puts what stays in a storage below what goes through it", () => {
  const through = { part: "Ore", fluid: false, amount: "30" };
  const build = { ...nothing, count: "1", through };
  render(
    <BuildInfo iconDir="/" build={build} narrow={false} stored={<i>+30</i>} />,
  );
  // One column, so that they cannot cover each other.
  const column = screen.getByText("+30").parentElement!;
  expect(column).toHaveAttribute("data-many");
  expect(column).toHaveTextContent("30/min+30");
});

test("shows the number that was entered beside the one that contradicts it", () => {
  const build = { ...nothing, count: "3" };
  render(
    <BuildInfo
      iconDir="/"
      build={build}
      narrow={false}
      reason="You entered 2"
      entered="2"
    />,
  );
  expect(screen.getByText("3×")).toHaveAttribute("data-mismatch");
  expect(screen.getByText("3×")).toHaveAttribute("title", "You entered 2");
  expect(screen.getByText("≠ 2")).toHaveAttribute("title", "You entered 2");
});

test("tells an entered rate from a number of machines", () => {
  const show = (fluid: boolean) => {
    const build = { ...nothing, count: "3", rated: { fluid } };
    render(
      <BuildInfo iconDir="/" build={build} narrow={false} entered="100" />,
    );
  };
  show(false);
  expect(screen.getByText("≠ 100")).toHaveTextContent("≠ 100/min");
  cleanup();
  show(true);
  expect(screen.getByText("≠ 100")).toHaveTextContent("≠ 100m³/min");
});
