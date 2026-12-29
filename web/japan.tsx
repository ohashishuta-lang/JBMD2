import { tr } from "./i18n.ts";
import React, { useRef, useState } from "react";

// World pixels of GSI's Web Mercator XYZ tiles at zoom level 6.
const world = 256 * 2 ** 6;
const width = 600,
  height = 360;
export const lonX = (lon: number) => ((lon + 180) / 360) * world;
export const latY = (lat: number) =>
  ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * world;
const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));
const HOME = { x: lonX(137), y: latY(35.3), zoom: 1 };
export type View = typeof HOME;
const presets: [string, number, number, number][] = [
  ["日本列島", 137, 35.3, 1],
  ["北日本", 141.5, 41, 1.95],
  ["東日本", 139.7, 36.3, 2.95],
  ["西日本", 133.4, 33.7, 2.95],
  ["南西諸島", 127.8, 26.4, 2.45],
  ["小笠原諸島", 142, 26, 2.45],
  ["全域", 138.2, 34.5, 0.84],
];
// Display names are shared by the flat map, relief view and globe. Keep
// the original keys stable when a user switches languages mid-exercise.
const placeNames: Record<string, string> = {
  日本列島: "Japan",
  北日本: "North",
  東日本: "East",
  西日本: "West",
  南西諸島: "Nansei Islands",
  小笠原諸島: "Ogasawara",
  全域: "Full map",
  札幌: "Sapporo",
  仙台: "Sendai",
  東京: "Tokyo",
  大阪: "Osaka",
  福岡: "Fukuoka",
  那覇: "Naha",
  稚内: "Wakkanai",
  釧路: "Kushiro",
  函館: "Hakodate",
  青森: "Aomori",
  秋田: "Akita",
  新潟: "Niigata",
  金沢: "Kanazawa",
  名古屋: "Nagoya",
  広島: "Hiroshima",
  高知: "Kochi",
  鹿児島: "Kagoshima",
  石垣: "Ishigaki",
  奄美: "Amami",
  父島: "Chichijima",
  沖ノ鳥島: "Okinotorishima",
  南鳥島: "Minamitorishima",
  日本海: "Sea of Japan",
  太平洋: "Pacific Ocean",
  東シナ海: "East China Sea",
};
export function placeName(name: string) {
  return tr(name, placeNames[name] ?? name);
}
const scale = (v: View) => 0.268 * v.zoom;
function bounded(x: number, y: number, zoom: number): View {
  return {
    x: clamp(x, lonX(122), lonX(154)),
    y: clamp(y, latY(46), latY(20)),
    zoom: clamp(zoom, 0.84, 4),
  };
}
export function useMap() {
  const [view, move] = useState<View>(HOME);
  return { view, move };
}
type SharedMap = ReturnType<typeof useMap>;
export function project(view: View, lon: number, lat: number) {
  const k = scale(view);
  return [
    width / 2 + k * (lonX(lon) - view.x),
    height / 2 + k * (latY(lat) - view.y),
  ];
}
export function MapControls({ view, move }: SharedMap) {
  const preset = presets.find(
    ([_, lon, lat, z]) =>
      view.x === lonX(lon) && view.y === latY(lat) && view.zoom === z,
  );
  const zoomBy = (factor: number) =>
    move(bounded(view.x, view.y, view.zoom * factor));
  return (
    <div className="mapbar">
      <div className="maptools">
        <span>{tr("地図連動", "Linked maps")}</span>
        <select
          aria-label={tr("地図の表示範囲", "Map region")}
          value={preset?.[0] ?? ""}
          onChange={(e) => {
            const [, lon, lat, z] = presets.find(
              (p) => p[0] === e.target.value,
            )!;
            move(bounded(lonX(lon), latY(lat), z));
          }}
        >
          {!preset && (
            <option value="" disabled>
              {tr("カスタム", "Custom")}
            </option>
          )}
          {presets.map(([name]) => (
            <option key={name} value={name}>
              {placeName(name)}
            </option>
          ))}
        </select>
        <button
          aria-label={tr("地図を縮小", "Zoom out")}
          disabled={view.zoom <= 0.84}
          onClick={() => zoomBy(1 / 1.4)}
        >
          −
        </button>
        <output>{view.zoom.toFixed(1)}×</output>
        <button
          aria-label={tr("地図を拡大", "Zoom in")}
          disabled={view.zoom >= 4}
          onClick={() => zoomBy(1.4)}
        >
          ＋
        </button>
        <button
          aria-label={tr("地図を初期位置に戻す", "Reset map")}
          onClick={() => move(HOME)}
        >
          {tr("初期位置", "Reset")}
        </button>
      </div>
      <span className="mapnote">
        {tr(
          "模擬航跡　破線は区画の更新順",
          "Simulated tracks · Dashes show zone updates in sequence",
        )}
      </span>
      <a
        href="https://maps.gsi.go.jp/development/ichiran.html"
        target="_blank"
        rel="noopener noreferrer"
      >
        {tr(
          "出典　国土地理院「白地図」「陰影起伏図」を加工 ↗",
          "Adapted from GSI Japan blank and hillshade maps ↗",
        )}
      </a>
    </div>
  );
}
// City names are editorial orientation labels, independent of exercise reports.
export const cities: [string, number, number, number, number, number][] = [
  ["札幌", 141.35, 43.06, -1, 0, 0],
  ["仙台", 140.87, 38.27, 1, 0, 0],
  ["東京", 139.69, 35.69, 1, 0, 0],
  ["大阪", 135.5, 34.69, 1, 13, 0],
  ["福岡", 130.4, 33.59, -1, 0, 0],
  ["那覇", 127.68, 26.21, -1, 0, 0],
  ["稚内", 141.67, 45.42, -1, 0, 1.3],
  ["釧路", 144.38, 42.98, 1, 0, 1.3],
  ["函館", 140.73, 41.77, -1, 0, 1.5],
  ["青森", 140.74, 40.82, 1, 0, 1.4],
  ["秋田", 140.1, 39.72, -1, 0, 1.6],
  ["新潟", 139.04, 37.92, -1, 0, 1.4],
  ["金沢", 136.66, 36.56, -1, -8, 1.65],
  ["名古屋", 136.91, 35.18, 1, 12, 1.8],
  ["広島", 132.46, 34.39, -1, -9, 1.35],
  ["高知", 133.53, 33.56, 1, 7, 1.45],
  ["鹿児島", 130.56, 31.6, -1, 2, 1.3],
  ["石垣", 124.17, 24.34, 1, 0, 1.3],
  ["奄美", 129.49, 28.38, 1, 0, 1.35],
  ["父島", 142.19, 27.09, 1, 0, 1.35],
  ["沖ノ鳥島", 136.08, 20.43, 1, 0, 1.2],
  ["南鳥島", 153.98, 24.29, -1, 0, 1.2],
];
export function JapanMap({
  view,
  move,
  side,
  standalone = false,
  onMapError,
  children,
}: SharedMap & {
  side: string;
  standalone?: boolean;
  onMapError?: () => void;
  children: React.ReactNode;
}) {
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    initial: View;
  } | null>(null);
  const k = scale(view);
  const [left, top] = [
    300 + (53 * 256 - view.x) * k,
    180 + (22 * 256 - view.y) * k,
  ];
  const lines = Array.from(
    { length: view.zoom >= 2 ? 24 : 10 },
    (_, i) => i * (view.zoom >= 2 ? 2 : 5),
  );
  const bg = React.useId() + "-water";
  return (
    <svg
      className="field"
      viewBox="0 0 600 360"
      tabIndex={0}
      aria-label={
        standalone
          ? tr(
              "日本地図の平面図。ドラッグまたは矢印キーで移動",
              "Map of Japan. Drag or use arrow keys to pan.",
            )
          : side +
            tr(
              " 日本地図と模擬航跡。ドラッグまたは矢印キーで左右の地図を同時に移動",
              " · Map of Japan with simulated tracks. Drag or use arrow keys to pan all linked maps.",
            )
      }
      onPointerDown={(e) => {
        if (
          !e.isPrimary ||
          e.button !== 0 ||
          (e.target as Element).closest(".track")
        )
          return;
        drag.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          initial: view,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio =
          Math.max(width / rect.width, height / rect.height) / scale(d.initial);
        move(
          bounded(
            d.initial.x - (e.clientX - d.x) * ratio,
            d.initial.y - (e.clientY - d.y) * ratio,
            d.initial.zoom,
          ),
        );
      }}
      onLostPointerCapture={(e) => {
        if (drag.current?.id === e.pointerId) drag.current = null;
      }}
      onKeyDown={(e) => {
        const arrows: Record<string, number[]> = {
          ArrowUp: [0, -1],
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowDown: [0, 1],
        };
        if (!Object.hasOwn(arrows, e.key)) return;
        e.preventDefault();
        const [x, y] = arrows[e.key];
        move(bounded(view.x + (x * 50) / k, view.y + (y * 50) / k, view.zoom));
      }}
    >
      <title>
        {standalone
          ? tr("日本列島　国土地理院の地図", "Japan · GSI Japan")
          : tr(
              "国土地理院の日本地図。左右連動でドラッグ移動できます。",
              "Map from GSI Japan. Drag to pan all linked maps.",
            )}
      </title>
      <defs>
        <radialGradient id={bg}>
          <stop stopColor="#17374c" />
          <stop offset="1" stopColor="#0e2133" />
        </radialGradient>
      </defs>
      <rect width={width} height={height} fill={`url(#${bg})`} />
      <g className="graticule" fill="#7192a7" fontSize="10">
        {lines.map((n) => {
          const [x, y] = project(view, 115 + n, 15 + n);
          return (
            <g key={n}>
              <path
                d={`M${x} 0v360M0 ${y}h600`}
                stroke="#527c96"
                strokeOpacity=".31"
                strokeWidth=".75"
              />
              {x > 44 && x < 568 && (
                <text x={x + 4} y="15">
                  {115 + n}°E
                </text>
              )}
              {y > 22 && y < 353 && (
                <text x="7" y={y - 5}>
                  {15 + n}°N
                </text>
              )}
            </g>
          );
        })}
      </g>
      <image
        onError={onMapError}
        href="/japan.svg"
        x={left}
        y={top}
        width={1792 * k}
        height={1792 * k}
      />
      <g
        fontFamily="inherit"
        fontSize="12"
        fontWeight="500"
        fill="#e3f0f6"
        stroke="#102435"
        strokeWidth="3"
        paintOrder="stroke"
        strokeLinejoin="round"
      >
        {cities
          .filter((c) => view.zoom >= c[5])
          .map(([name, lon, lat, dir, offset]) => {
            const [x, y] = project(view, lon, lat);
            return (
              <g key={name} transform={`translate(${x} ${y})`}>
                <circle r="2.3" strokeWidth="2" />
                <text
                  x={dir * 6}
                  y={4 + offset}
                  textAnchor={dir < 0 ? "end" : "start"}
                >
                  {placeName(name)}
                </text>
              </g>
            );
          })}
      </g>
      {(
        [
          ["日本海", 134, 38.5],
          ["太平洋", 141, 29.6],
          ["東シナ海", 122.8, 32.7],
        ] as const
      ).map(([name, lon, lat]) => {
        const [x, y] = project(view, lon, lat);
        return (
          <text
            key={name}
            x={x}
            y={y}
            textAnchor="middle"
            fill="#7da4ba"
            fontSize="12"
            letterSpacing={tr("4", "0.6")}
          >
            {placeName(name)}
          </text>
        );
      })}
      {children}
      <g transform="translate(576 34)" fill="#a3bacb">
        <text x="-4" y="-14" fontSize="11">
          N
        </text>
        <path d="M0 -10L7 9 0 4 -7 9Z" />
      </g>
    </svg>
  );
}
