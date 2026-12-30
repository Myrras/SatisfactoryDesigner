import type { Point } from "../plan/types";
import styles from "./PartEdge.module.css";

/** What the largest label of lines with these amounts takes, as `PartEdge` makes it. */
export function labelSize(
  canvas: Element,
  amounts: string[],
  unit: string,
): Point {
  const label = document.createElement("div");
  label.className = styles.label;
  const rate = document.createElement("span");
  rate.className = styles.rate;
  rate.dataset.unit = unit;
  label.append(document.createElement("img"), rate);
  canvas.querySelector(".react-flow__edgelabel-renderer")?.append(label);
  const size = { x: 0, y: 0 };
  for (const amount of new Set(amounts)) {
    rate.textContent = amount;
    size.x = Math.max(size.x, label.offsetWidth);
    size.y = Math.max(size.y, label.offsetHeight);
  }
  label.remove();
  return size;
}
