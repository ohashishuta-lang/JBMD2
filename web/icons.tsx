import React from "react";
const ink = {
  lab: "M12 21a9 9 0 1 1 9-9 9 9 0 0 1-9 9ZM12 17a5 5 0 1 1 5-5 5 5 0 0 1-5 5ZM12 12l8-8M12 11v2",
  globe:
    "M12 21a9 9 0 1 1 9-9 9 9 0 0 1-9 9ZM3 12h18M12 3c-5 4-5 14 0 18 5-4 5-14 0-18Z",
  map: "m3 5 6-2 6 3 6-2v15l-6 2-6-3-6 2ZM9 3v15m6-12v15",
  city: "M3 21V7l8-4v18m0-12h8v12M2 21h20M6 9h1m-1 4h1m-1 4h1m8-4h1m-1 4h1",
  compare: "M4 4v16h16M8 16v-5m5 5V6m5 10V9",
  weather: "M2 12h5l3-8 4 16 3-8h5",
  history: "M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l4 2",
  edit: "M3 6h6m4 0h8M3 12h11m4 0h3M3 18h3m4 0h11M9 4v4h4V4Zm5 6v4h4v-4ZM6 16v4h4v-4Z",
  file: "M3 19V5h7l2 3h9v11Zm0-8h18",
  play: "M7 4v16l13-8Z",
  pause: "M6 5h4v14H6zm8 0h4v14h-4z",
  start: "M5 5v14M19 5 8 12l11 7Z",
  back: "M19 5 9 12l10 7ZM5 5v14",
  next: "M5 5l10 7-10 7Zm14 0v14",
  down: "m6 9 6 6 6-6",
  go: "m9 6 6 6-6 6",
  x: "m6 6 12 12M6 18 18 6",
  list: "M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1",
  search: "M10 17a7 7 0 1 1 7-7 7 7 0 0 1-7 7Zm5-2 6 6",
  filter: "M3 5h18l-7 8v6l-4 2v-8Z",
  info: "M12 21a9 9 0 1 1 9-9 9 9 0 0 1-9 9ZM12 11v5m0-9v.5",
  inspect:
    "M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M12 16a4 4 0 1 1 4-4 4 4 0 0 1-4 4Z",
  layers: "m3 8 9-5 9 5-9 5ZM3 12l9 5 9-5M3 16l9 5 9-5",
  arc: "M3 18Q11-4 21 18M3 18h.5m17 0h.5M12 8v1",
  plus: "M5 12h14m-7-7v14",
  minus: "M5 12h14",
  expand: "M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5",
  shrink: "M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5",
  rotate: "M3 11a9 9 0 1 1 3 8M3 5v6h6",
  diagram: "M4 5h6v5H4zm10 9h6v5h-6zm-7-4v6h7m3-2V7h-7",
  diamond: "M12 2 22 12 12 22 2 12Z",
  time: "M12 21a9 9 0 1 1 9-9 9 9 0 0 1-9 9Zm0-14v5l4 2",
  signal: "M4 19v-2m5 2v-6m5 6V9m5 10V5",
};
export function Glyph({
  name,
  size = 16,
}: {
  name: keyof typeof ink;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill={
        ["play", "pause", "back", "start", "next"].includes(name)
          ? "currentColor"
          : "none"
      }
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinejoin="round"
      strokeLinecap="round"
      style={{ flexShrink: 0 }}
    >
      <path d={ink[name]} />
    </svg>
  );
}
export function Mark() {
  return (
    <div className="brand">
      <svg width="26" height="26" viewBox="0 0 28 28" aria-hidden="true">
        <path
          fill="currentColor"
          d="M14 1 27 24H21L14 11 7 24H1ZM14 16 19 25H9Z"
        />
      </svg>
      JBMD<span>2</span>
      <small>v1.0.0</small>
    </div>
  );
}
export function SymbolMark({
  side,
  size = 20,
}: {
  side: number;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <path
        fill="currentColor"
        fillOpacity=".1"
        d={side ? "M3 4H21V20H3Z" : "M12 1.6 22.4 12 12 22.4 1.6 12Z"}
      />
      <path
        d={side ? "m7 16 5-8 5 8M9 13h6" : "M8 14l5-5 3 3m-3-3 2 1m-7 4 2 2"}
        strokeWidth="1.7"
      />
    </svg>
  );
}
