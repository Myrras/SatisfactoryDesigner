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

/** Icon of a part, machine or outpost; the "any part" icon for `""`. */
export const iconSrc = (iconDir: string, name: string): string =>
  OURS[name] ?? convertFileSrc(`${iconDir}/${name.replace(/ /g, "_")}.png`);
