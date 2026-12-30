/** Our own line icons, in the colour and size of the text around them. */

const PATHS = {
  tick: "M3 8.5l3.4 3.4L13 4.6",
  hammer: "M6.4 4.6 9 2l5 5-2.6 2.6zM8.4 7.6l-6 6",
  alert: "M8 3v6M8 12.8v.2",
  info: "M8 7.2v5.8M8 3v.2",
  chevron: "M6 3.5 10.5 8 6 12.5",
  share:
    "M5.9 7.1l4.2-2.2M5.9 8.9l4.2 2.2M6 8a2 2 0 1 0-4 0 2 2 0 0 0 4 0zM14 4a2 2 0 1 0-4 0 2 2 0 0 0 4 0zM14 12a2 2 0 1 0-4 0 2 2 0 0 0 4 0z",
  copy: "M6 5.5h7.5V14H6zM10.5 5.5V2H3v8.5h3",
  save: "M8 2v7.5M4.8 6.5 8 9.7l3.2-3.2M2.5 13.5h11",
  pencil: "M2.5 13.5l.7-3.2L10.8 2.7l2.5 2.5-7.6 7.6zM9 4.5 11.5 7",
  undo: "M5.5 2.5 2.5 5.5l3 3M2.5 5.5H9a4 4 0 0 1 0 8H5.5",
  bin: "M2.5 4.5h11M6 4.5V2.5h4v2M4 4.5l.7 9h6.6l.7-9",
  map: "M2 4l4-1.5L10 4l4-1.5V12l-4 1.5L6 12l-4 1.5zM6 2.5V12M10 4v9.5",
  landscape: "M1.5 13 6 5.5l3 4.7 1.7-2.5L14.5 13zM12.5 3.5v.2",
  tidy: "M2 6h4v4H2zM10 1.8h4v4h-4zM10 10.2h4v4h-4zM6 8h2M10 3.8H8v8.4h2",
  wand: "M2.5 13.5 9 7M11.5 1.8v3M10 3.3h3M13.5 7.5v2M12.5 8.5h2M6 2.5v2M5 3.5h2",
  cross: "M3.5 3.5l9 9M12.5 3.5l-9 9",
};

export default function Glyph({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
