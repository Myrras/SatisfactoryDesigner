import { convertFileSrc } from "@tauri-apps/api/core";

import anyPart from "../icons/anypart.svg";
import blueprint from "../icons/blueprint.svg";
import outpost from "../icons/outpost.svg";

/** What the game has no picture of. */
const OURS: Record<string, string> = {
  "": anyPart,
  Outpost: outpost,
  Blueprint: blueprint,
};

/**
 * A picture that is not there, of something new in the game, becomes the "any
 * part" icon. Returns how to stop.
 */
export function keepIcons(): () => void {
  const replace = ({ target }: Event) => {
    if (!(target instanceof HTMLImageElement)) return;
    if (target.getAttribute("src") !== anyPart) target.src = anyPart;
  };
  // Such an error does not bubble, but it can be caught on the way down.
  document.addEventListener("error", replace, true);
  return () => document.removeEventListener("error", replace, true);
}

/** Icon of a part, machine or outpost; the "any part" icon for `""`. */
export const iconSrc = (iconDir: string, name: string): string =>
  OURS[name] ?? convertFileSrc(`${iconDir}${name.replace(/ /g, "_")}.png`);
