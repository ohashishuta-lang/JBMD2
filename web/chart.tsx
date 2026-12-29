import { tr } from "./i18n.ts";
import React from "react";
import { anchor, inconsistentIds, snapshot } from "./replay";
import { JapanMap, project, View, useMap } from "./japan";

export type Track = { zone: string | null; rev: number };
export type State = Record<string, Track>;
export type Msg = {
  run: string;
  id: string;
  seq: number;
  rev: number;
  sent: number;
  zone: string | null;
};
export type Frame = {
  run: string;
  tick: number;
  emitted: Msg[];
  delivered: (Msg & { at: number; attempt: number })[];
  state: State;
  source: State;
  expected: { state: State; decisions: string[] };
  decisions: string[];
  errors: string[];
};
const headings: Record<string, number> = {
  "T-07": 64,
  "T-12": 217,
  "T-23": 131,
};
function position(view: View, id: string, zone: string) {
  const [lon, lat] = anchor(id, zone);
  return project(view, lon, lat);
}

export function Chart({
  side,
  frames,
  tick,
  focus,
  select,
  map,
}: {
  map: ReturnType<typeof useMap>;
  side: "A" | "B";
  frames: Frame[];
  tick: number;
  focus: string;
  select: (id: string) => void;
}) {
  const left = side === "A",
    fill = left ? "#60d7e4" : "#f1c277";
  const field = left ? "source" : "state";
  const state = frames[tick]?.[field] || {};
  const poses = snapshot(frames, tick, left ? "source" : "receiver");
  const conflicts = left ? [] : inconsistentIds(frames, tick);
  const items = Object.entries(state).filter(([, v]) => v.zone);
  const onMap = items.filter(([id, v]) => {
    const [x, y] = position(map.view, id, v.zone!);
    return x >= 0 && x <= 600 && y >= 0 && y <= 360;
  });
  return (
    <section className="chart">
      <div className="chart-top">
        <b>
          <em className={left ? "tagA" : "tagB"}>{side}</em>
          {left ? tr("発信装置", "Source") : tr("受信装置", "Receiver")}
        </b>
        <span>
          {conflicts.length > 0 && (
            <strong className="fail">
              {tr("判定と状態が不整合", "Decision conflict")}{" "}
              {conflicts.join(tr("、", ", "))}　
            </strong>
          )}
          {items.length} {tr("航跡", items.length === 1 ? "track" : "tracks")}
          {items.length > onMap.length &&
            tr(" ・ 範囲外 ", " · Outside view ") +
              (items.length - onMap.length)}
        </span>
      </div>
      <JapanMap side={side} {...map}>
        {items.map(([id, v]) => {
          const [x, y] = position(map.view, id, v.zone!);
          const trail =
            poses
              .find((p) => p.id === id)
              ?.trail.map(([x, y]) => project(map.view, x, y)) ?? [];
          const active = id === focus;
          const tone = conflicts.includes(id)
            ? "#ff827c"
            : active
              ? fill
              : "#a4bccd";
          const rev = v.rev;
          const labelX = x > 500 || (x < 255 && x >= 96) ? -94 : 18;
          const labelY = Math.min(Math.max(-28, 4 - y), 316 - y);
          if (!onMap.some(([key]) => key === id)) return null;
          return (
            <g
              key={id}
              className="track"
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  select(id);
                }
              }}
              onClick={() => select(id)}
              style={{ cursor: "pointer" }}
              aria-label={tr(
                `${id} 区画${v.zone} 第${rev}版`,
                `${id} zone ${v.zone}, revision ${rev}`,
              )}
            >
              {active && (
                <polyline
                  points={trail.map((p) => p.join(",")).join(" ")}
                  stroke={tone}
                  strokeDasharray="4 6"
                  opacity={active ? ".83" : ".43"}
                  fill="none"
                  strokeWidth="1.6"
                  pointerEvents="none"
                />
              )}
              {active &&
                trail
                  .filter(
                    ([tx, ty], i) =>
                      i === 0 ||
                      tx !== trail[i - 1][0] ||
                      ty !== trail[i - 1][1],
                  )
                  .map(([tx, ty], i) => (
                    <circle
                      key={i}
                      cx={tx}
                      cy={ty}
                      r="2.5"
                      fill={tone}
                      opacity=".8"
                    />
                  ))}
              <g transform={`translate(${x} ${y})`}>
                {active && (
                  <>
                    <circle
                      r="24"
                      stroke={tone}
                      strokeWidth="1.1"
                      fill={tone}
                      fillOpacity=".08"
                      opacity=".88"
                    />
                    <circle r="34" stroke={tone} fill="none" opacity=".22" />
                  </>
                )}
                <circle r="18" fill="transparent" />
                <path
                  transform={`rotate(${headings[id] ?? 0})`}
                  fill={tone}
                  stroke="#102238"
                  strokeWidth="1"
                  d="M0 -13L9 10 0 6 -9 10Z"
                />
                <g transform={`translate(${labelX} ${labelY})`}>
                  <rect
                    x="0"
                    y="1"
                    width="78"
                    height="39"
                    rx="3"
                    stroke={active ? tone : "#354b5d"}
                    strokeOpacity=".6"
                    fill="#0e1e2e"
                  />
                  <text x="7" y="17" fontSize="15" fontWeight="600" fill={tone}>
                    {id}
                  </text>
                  <text x="7" y="33" fill="#bbcbd8" fontSize="12">
                    {v.zone} / REV {rev}
                  </text>
                </g>
              </g>
            </g>
          );
        })}
      </JapanMap>
    </section>
  );
}
