import { Background, BackgroundVariant, useViewportStore } from "@xyflow/react";

/** The width of a floor tile, on a canvas that is not spread. */
const TILE = 40;

/** The joints of the concrete floor: fewer when zoomed out. */
export default function Floor({ spread }: { spread: number }) {
  const tiles = useViewportStore(
    ({ transform }) =>
      2 ** Math.max(0, Math.ceil(Math.log2(0.5 / transform[2]))),
  );
  return (
    <Background variant={BackgroundVariant.Lines} gap={TILE * spread * tiles} />
  );
}
