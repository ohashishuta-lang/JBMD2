import { tr } from "./i18n.ts";
import React, { useEffect, useRef, useState, useImperativeHandle } from "react";
import { Glyph } from "./icons";
import { JapanMap, project, useMap } from "./japan";
import { seatHistory } from "./seatHistory";
import { eventLabels, labels, type Result, type Session } from "./team";
import type { Point } from "./experiment";
import "./seatReplay.css";

const stamp = (v: number) =>
  (v >= 60 ? "01:" : "00:") + String(Math.floor(v) % 60).padStart(2, "0");

type MapState = ReturnType<typeof useMap>;

// Match the relative scale of the top-down field. The basemap is only a
// backdrop. No geographic coordinates enter the exercise or its messages.
function Path({
  points,
  map,
  control = false,
  secondary = false,
  stop = false,
}: {
  points: Point[];
  map: MapState;
  control?: boolean;
  secondary?: boolean;
  stop?: boolean;
}) {
  if (!points.length) return null;
  const [x, y] = project(map.view, 136.5, 35.3);
  const k = 5.75 * map.view.zoom;
  const xy = points.map(([u, , v]) => [x + k * u, y + k * v]);
  const [cx, cy] = xy.at(-1)!;
  const color = secondary ? "#70c5ff" : "#ffa581";
  return (
    <g stroke={color} fill={color} pointerEvents="none">
      <polyline
        points={xy.map((p) => p.join(",")).join(" ")}
        strokeDasharray={control ? undefined : "5 5"}
        strokeWidth="2.7"
        fill="none"
      />
      {!control &&
        xy
          .slice(0, -1)
          .map(([u, v], i) => <circle key={i} cx={u} cy={v} r="3.6" />)}
      <g transform={`translate(${cx} ${cy})`}>
        <circle r="19" fillOpacity=".09" strokeWidth="1.4" />
        {stop ? (
          <path d="M-6 -6L6 6M-6 6L6 -6" strokeWidth="3" />
        ) : (
          <path
            d={control ? "M0 -7L7 0L0 7L-7 0Z" : "M-5 -5h10v10h-10Z"}
            stroke="#0a151e"
            strokeWidth="1.4"
          />
        )}
      </g>
    </g>
  );
}
function Panel({
  seat,
  title,
  version,
  summary,
  detail,
  map,
  children,
  warn = false,
}: {
  seat: "control" | "receive" | "review";
  title: string;
  version: number | undefined;
  summary: string;
  detail: string;
  map: MapState;
  children: React.ReactNode;
  warn?: boolean;
}) {
  return (
    <div className="sr-panel" data-seat={seat} data-warn={warn}>
      <div className="sr-panel-head">
        <b>{title}</b>
        <strong>{version ? "v" + version : "—"}</strong>
      </div>
      <div className="sr-map">
        <JapanMap side={title} {...map}>
          {children}
        </JapanMap>
      </div>
      <div className="sr-caption">
        <b>{summary}</b>
        <span>{detail}</span>
      </div>
    </div>
  );
}

type ReplayProps = {
  session: Session;
  result: Result;
  initialTime: number;
  controlRef: React.Ref<{ pause: () => void }>;
};
export function SeatReplay(props: ReplayProps) {
  // No full session data ever goes to a separate desk.
  if (props.session.actions.length !== 6) return null;
  return <Replay key={JSON.stringify(props.session)} {...props} />;
}
function Replay({ session, result, initialTime, controlRef }: ReplayProps) {
  const map = useMap();
  const home = useRef(map.view).current;
  const [time, show] = useState(initialTime);
  const head = useRef(initialTime);
  const [playing, play] = useState(false);
  const [speed, setSpeed] = useState(1);
  useImperativeHandle(controlRef, () => ({ pause: () => play(false) }), []);
  function jump(t: number) {
    play(false);
    head.current = t;
    show(t);
  }
  useEffect(() => {
    if (!playing) return;
    let id = 0,
      last = performance.now();
    function tick(now: number) {
      const t = Math.min(
        60,
        head.current + speed * Math.min(0.25, Math.max(0, now - last) / 1000),
      );
      head.current = t;
      last = now;
      show(Math.floor(t * 20) / 20);
      if (t >= 60) play(false);
      else id = requestAnimationFrame(tick);
    }
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [playing, speed]);

  const { round, id, control, receive, review } = seatHistory(result, time);
  const r = result.rounds[round];
  const event = session.events?.find((e) => e.round === round);
  const received = receive.messages.at(-1);
  const reviewed = review.messages.at(-1);
  const ref = control.reference ?? control.source?.rev;
  const isOld = !!received && received.rev !== ref;
  const compare = received
    ? isOld
      ? tr("旧版", "Outdated report")
      : tr("一致", "Report matches")
    : tr("未着", "No report");
  const reply = r.query?.status === "late" ? r.query.at : null;
  const note = control.hit
    ? tr("模擬接触 ", "Simulated contact at ") +
      control.hit.at.toFixed(2) +
      tr(" 秒", " s")
    : control.late
      ? tr(
          `${stamp(control.late.at)} に v${control.late.rev} が遅着。判断は確定済み`,
          `v${control.late.rev} arrived at ${stamp(control.late.at)}, after the decision.`,
        )
      : control.failed
        ? tr("照会失敗。応答なし", "Request failed. No reply.")
        : review.lookup === "arrived"
          ? tr("照会に1秒で応答", "Reply received in 1 s")
          : review.lookup === "legacy"
            ? tr("照会に即時応答（旧記録）", "Immediate reply (legacy)")
            : review.lookup === "missing"
              ? tr("照会の回答が期限までに未着", "No reply by the deadline")
              : receive.choice === "query"
                ? session.legacy
                  ? tr("照会に即時応答（旧記録）", "Immediate reply (legacy)")
                  : tr("照会の回答を待機中", "Waiting for a reply")
                : tr(
                    "橙は模擬機 A、青は模擬機 B",
                    "Aircraft A in orange, B in blue",
                  );
  const reference =
    control.reference === null
      ? tr("発信記録を更新中", "Updating source reports")
      : tr(
          `照合基準 v${control.reference}　／　受信 ${compare}`,
          `Reference v${control.reference} · ${compare}`,
        );
  return (
    <section
      className="sr-replay"
      aria-label={tr("3席の同期リプレイ", "Synchronized replay")}
    >
      <div className="sr-head">
        <h2>
          <Glyph name="layers" />
          {tr("3席の同期リプレイ", "Synchronized replay")}
        </h2>
        <code>{id}</code>
        {event && (
          <b>
            {tr("教官　", "Instructor · ")}
            {eventLabels[event.kind]}
          </b>
        )}
        <div className="sr-jumps">
          {result.rounds.map((x) => (
            <button
              key={x.i}
              aria-pressed={round === x.i}
              onClick={() => jump(x.t + 1)}
            >
              {tr(`第${x.i + 1}場面`, `Round ${x.i + 1}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="sr-grid">
        <Panel
          seat="control"
          map={map}
          title={tr("統制席", "Control desk")}
          version={control.source?.rev}
          summary={reference}
          detail={note}
          warn={!!control.late || control.failed}
        >
          <Path
            map={map}
            points={control.a}
            control
            stop={!!control.hit || !control.source?.point}
          />
          <Path
            map={map}
            points={control.b}
            control
            secondary
            stop={!!control.hit || time >= result.run.tracks[round * 2 + 1].end}
          />
        </Panel>
        <Panel
          seat="receive"
          map={map}
          title={tr("受信席", "Receiving desk")}
          version={received?.rev}
          summary={
            receive.choice
              ? labels[receive.choice]
              : tr("受信履歴を再生中", "Replaying reports")
          }
          detail={
            received
              ? tr(
                  `発信 ${stamp(received.sent)}　受信 ${stamp(received.at)}`,
                  `Sent ${stamp(received.sent)} · Received ${stamp(received.at)}`,
                )
              : tr("採用した報告なし", "No accepted reports")
          }
          warn={!received || isOld}
        >
          <Path map={map} points={receive.messages.map((p) => p.point)} />
        </Panel>
        <Panel
          seat="review"
          map={map}
          title={tr("確認席", "Decision desk")}
          version={reviewed?.rev}
          summary={
            review.choice
              ? labels[review.choice]
              : tr("判断前", "Decision pending")
          }
          detail={
            !review.choice
              ? tr("確認時刻 ", "Decision at ") + stamp(r.t + 1)
              : review.lookup === "missing"
                ? tr("照会の回答が未着", "No reply at decision time")
                : reviewed
                  ? (review.lookup
                      ? tr("照会", "Reply")
                      : tr("転送", "Forwarded")) +
                    tr("　", " · ") +
                    (review.valid
                      ? tr("発信版と一致", "Matches source")
                      : tr("発信版と不一致", "Source mismatch"))
                  : tr(
                      "受信席が報告を保留",
                      "Receiving desk withheld the report",
                    )
          }
          warn={review.valid === false}
        >
          <Path map={map} points={review.messages.map((p) => p.point)} />
        </Panel>
      </div>
      <div className="sr-controls">
        <button
          aria-label={tr("3席の先頭へ", "Restart three-desk replay")}
          onClick={() => jump(0)}
        >
          <Glyph name="start" />
        </button>
        <button
          className="primary"
          aria-label={
            playing
              ? tr("3席を停止", "Pause three-desk replay")
              : tr("3席を再生", "Play three-desk replay")
          }
          onClick={() => {
            if (time === 60) jump(0);
            play(!playing);
          }}
        >
          <Glyph name={playing ? "pause" : "play"} />
        </button>
        <select
          aria-label={tr("3席の速度", "Three-desk replay speed")}
          value={speed}
          onChange={(e) => setSpeed(+e.target.value)}
        >
          {[0.5, 1, 2, 4].map((v) => (
            <option key={v} value={v}>
              {v}×
            </option>
          ))}
        </select>
        <code>
          {stamp(time)}.{Math.floor(time * 10) % 10}
        </code>
        <input
          aria-label={tr("3席の時刻", "Three-desk replay time")}
          type="range"
          min={0}
          max={60}
          step={0.05}
          value={time}
          onChange={(e) => jump(+e.target.value)}
        />
        <div className="sr-jumps">
          <button aria-pressed={time === r.t} onClick={() => jump(r.t)}>
            {tr("受信", "Received")} {stamp(r.t)}
          </button>
          <button aria-pressed={time === r.t + 1} onClick={() => jump(r.t + 1)}>
            {tr("確認", "Decision")} {stamp(r.t + 1)}
          </button>
          {reply !== null && (
            <button aria-pressed={time === reply} onClick={() => jump(reply)}>
              {tr("遅着", "Late reply")} {stamp(reply)}
            </button>
          )}
        </div>
      </div>
      <div className="sr-help">
        <span>
          {control.late
            ? tr(
                `回答は判断の${control.late.at - r.t - 1}秒後に到着。右の画面には、判断時点で見えていた情報だけが残ります。`,
                `The reply arrived ${control.late.at - r.t - 1} s after the decision. The right-hand view keeps only what was known at the deadline.`,
              )
            : review.choice &&
                review.lookup === "missing" &&
                received &&
                receive.choice === "query"
              ? tr(
                  `${stamp(r.t)} に受信席は v${received.rev} を転送せず、最新版を照会。${stamp(r.t + 1)} の判断までに確認席には報告が届きませんでした。`,
                  `At ${stamp(r.t)}, the receiving desk asked for an update instead of forwarding v${received.rev}. The decision desk had no report at ${stamp(r.t + 1)}.`,
                )
              : tr(
                  "統制席は発信版と模擬航跡を表示。受信席と確認席は各判断時の報告を保持します。",
                  "Control shows the simulated flight and source reports. The other desks keep the reports they had when they acted.",
                )}
        </span>
        <button onClick={() => map.move(home)}>
          {tr("地図を戻す", "Reset map")}
        </button>
        <a
          href="https://maps.gsi.go.jp/development/ichiran.html"
          target="_blank"
          rel="noopener noreferrer"
        >
          {tr(
            "国土地理院「白地図」「陰影起伏図」を加工 ↗",
            "Adapted from GSI Japan blank and hillshade maps ↗",
          )}
        </a>
      </div>
    </section>
  );
}
