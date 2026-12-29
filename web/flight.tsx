import { language, tr } from "./i18n.ts";
import React, { useEffect, useRef, useState } from "react";
import { inks, mountGlobe, type Angle } from "./globe";
import { inconsistentIds, snapshot, type Layer } from "./replay";
import type { Frame, Track } from "./chart";
import "./flight.css";

type Props = {
  frames: Frame[];
  time: number;
  liveSpeed: number;
  focus: string;
  select: (id: string) => void;
  flat: () => void;
  go: (t: number) => void;
};
const short = (v?: Track) =>
  !v ? "—" : (v.zone ?? tr("終了", "Ended")) + " · v" + v.rev;
export function Flight({
  frames,
  time,
  liveSpeed,
  focus,
  select,
  flat,
  go,
}: Props) {
  const views: [Layer, string][] = [
    ["control", tr("統制", "Control")],
    ["source", tr("発信 A", "Source A")],
    ["receiver", tr("受信 B", "Receiver B")],
  ];
  const angles: [Angle, string][] = [
    ["wide", tr("斜め", "Tilt")],
    ["over", tr("俯瞰", "Top")],
    ["follow", tr("追従", "Follow")],
    ["world", tr("地球", "Globe")],
  ];
  const locale = language();
  const [layer, setLayer] = useState<Layer>("control");
  const [angle, setAngle] = useState<Angle | "free">("wide");
  const [trails, setTrails] = useState(true);
  const [state, status] = useState<"loading" | "ok" | "failed">("loading");
  const [attempt, retry] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<ReturnType<typeof mountGlobe> | null>(null);
  const tick = Math.floor(time),
    frame = frames[tick];
  const poses = snapshot(frames, time, layer).filter((p) =>
    Object.hasOwn(inks, p.id),
  );
  const subject = poses.find((p) => p.id === focus);
  const a = frame?.source[focus],
    b = frame?.state[focus];
  const expected = frame?.expected.state[focus];
  const conflicts = inconsistentIds(frames, tick);
  const conflict = conflicts.includes(focus);
  const unknown = Object.keys(frame?.state ?? {}).filter(
    (id) => !Object.hasOwn(inks, id),
  );
  const mismatch = short(b) !== short(expected);
  const different = short(a) !== short(b);
  const data = { frames, time, liveSpeed, layer, focus, trails };
  const packet = frames
    .slice(0, tick + 1)
    .flatMap((f) => f.emitted)
    .reverse()
    .find((m) => m.id === focus);
  useEffect(() => {
    if (!host.current || state === "failed") return;
    try {
      const gl = mountGlobe(
        host.current,
        data,
        select,
        () => status("ok"),
        () => status("failed"),
        () => setAngle("free"),
      );
      api.current = gl;
      return () => {
        gl.dispose();
        api.current = null;
      };
    } catch {
      status("failed");
    }
  }, [attempt, state === "failed"]);
  useEffect(() => {
    api.current?.update(data);
  }, [frames, time, liveSpeed, layer, focus, trails, locale]);
  return (
    <div className="flight">
      <div className="orbit">
        <div className="orbit-host" ref={host} />
        {state === "loading" && (
          <div className="scene-cover">
            {tr("地形を読み込み中…", "Loading terrain…")}
          </div>
        )}
        {state === "failed" && (
          <div className="scene-cover" role="alert">
            <strong>
              {tr("3D表示を開始できません", "Could not load 3D view")}
            </strong>
            <span>
              {tr(
                "WebGL 2 または地図データをご確認ください。",
                "Check WebGL 2 support and map data.",
              )}
            </span>
            <button
              onClick={() => {
                setAngle("wide");
                status("loading");
                retry((n) => n + 1);
              }}
            >
              {tr("再試行", "Retry")}
            </button>
            <button onClick={flat}>
              {tr("2D地図に切り替え", "Switch to 2D")}
            </button>
          </div>
        )}
        <div
          className="orbit-mode"
          aria-label={tr("3Dの表示内容", "3D data layer")}
        >
          {views.map(([key, name]) => (
            <button
              key={key}
              aria-pressed={layer === key}
              onClick={() => setLayer(key)}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="orbit-angle" aria-label={tr("カメラ", "Camera")}>
          {angles.map(([key, name]) => (
            <button
              key={key}
              aria-pressed={angle === key}
              onClick={() => {
                api.current?.camera(key);
                setAngle(key);
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <div className="orbit-zoom">
          <button
            onClick={() => api.current?.magnify(1.25)}
            aria-label={tr("3D拡大", "Zoom in on 3D view")}
          >
            ＋
          </button>
          <button
            onClick={() => api.current?.magnify(0.8)}
            aria-label={tr("3D縮小", "Zoom out of 3D view")}
          >
            −
          </button>
        </div>
        <div className="orbit-caption">
          <b>
            {layer === "control"
              ? tr("統制用の架空飛行", "Simulated flight")
              : layer === "source"
                ? tr("発信された区画", "Source zones")
                : tr("受信機が返した区画", "Receiver zones")}
          </b>
          <span>
            {layer === "receiver" && conflict
              ? tr("判定と状態が不整合", "Decision conflict")
              : layer === "receiver" && !subject
                ? b?.zone === null
                  ? tr("選択中の航跡は終了済み", "Selected track ended")
                  : tr(
                      "選択中の航跡は未受信",
                      "Selected track not received yet",
                    )
                : angle === "follow" && !subject
                  ? tr(
                      "選択した航跡がないため広域表示",
                      "Wide view · Track unavailable",
                    )
                  : layer === "control"
                    ? tr(
                        "位置・高度は演出用",
                        "Illustrative position and altitude",
                      )
                    : tr("破線は区画の更新順", "Dashes show zone updates")}
          </span>
        </div>
        <button
          className="orbit-tail"
          aria-pressed={trails}
          onClick={() => setTrails((v) => !v)}
        >
          {tr("軌跡", "Trails")} {trails ? "ON" : "OFF"}
        </button>
      </div>
      <section className="observer">
        <div className="ob-head">
          <b>{tr("航跡一覧", "Tracks")}</b>
          <span>
            {poses.length} {tr("件を表示", "shown")}
          </span>
        </div>
        <div className="ob-row ob-cols">
          <span>{tr("航跡", "Track")}</span>
          <span>{tr("発信 A", "Source A")}</span>
          <span>{tr("受信 B", "Receiver B")}</span>
        </div>
        {Object.entries(inks).map(([id, color]) => {
          const source = frame?.source[id],
            dest = frame?.state[id];
          return (
            <button
              key={id}
              className="ob-row"
              aria-pressed={id === focus}
              onClick={() => select(id)}
            >
              <b style={{ color }}>
                <i />
                {id}
              </b>
              <span>{short(source)}</span>
              <span
                className={
                  conflicts.includes(id) ||
                  short(dest) !== short(frame?.expected.state[id])
                    ? "fail"
                    : short(source) !== short(dest)
                      ? "amber"
                      : ""
                }
              >
                {conflicts.includes(id) ? "⚠ " : ""}
                {dest ? short(dest) : tr("未受信", "Pending")}
              </span>
            </button>
          );
        })}
        {unknown.length > 0 && (
          <div className="ob-extra fail" role="alert">
            {tr("演習外の受信ID（3D対象外）", "Unknown IDs omitted from 3D")}{" "}
            {unknown.join(tr("、", ", "))}
          </div>
        )}
        <div className="ob-detail">
          <div className="ob-head">
            <b style={{ color: inks[focus] }}>{focus}</b>
            <strong
              className={
                conflict || mismatch ? "fail" : different ? "amber" : "ok"
              }
            >
              {conflict
                ? tr("判定と状態が不整合", "Decision conflict")
                : mismatch
                  ? tr("期待値と不一致", "Unexpected")
                  : different
                    ? tr("発受信に差", "Out of sync")
                    : !a
                      ? tr("発信前", "Not sent")
                      : !a.zone
                        ? tr("終了済み", "Ended")
                        : tr("発受信が一致", "In sync")}
            </strong>
          </div>
          <p>
            {conflict
              ? tr(
                  "採否の履歴と受信機が返した状態が食い違っています。受信側の表示は返された状態を優先します。",
                  "The receiver state conflicts with its decision history. This view shows the state it returned.",
                )
              : !a
                ? tr("この時刻までに発信はありません。", "No reports sent yet.")
                : mismatch
                  ? !b ||
                    !expected ||
                    !b.zone ||
                    (expected.zone && b.rev >= expected.rev)
                    ? tr(
                        `受信状態が期待値 ${short(expected)} と異なります。`,
                        `Expected ${short(expected)}. The receiver reports a different state.`,
                      )
                    : !a.zone && b?.zone && expected?.zone === null
                      ? tr(
                          "終了後に旧版を採用し、航跡が復活しました。",
                          "An older revision restored a track that had already ended.",
                        )
                      : tr(
                          `受信側が古い版に戻りました。期待値は ${short(expected)} です。`,
                          `The receiver reverted to an older revision. Expected ${short(expected)}.`,
                        )
                  : different
                    ? b
                      ? tr(
                          `発信側は第${a.rev}版。受信側は第${b.rev}版を保持しています。`,
                          `The source has v${a.rev}. The receiver has v${b.rev}.`,
                        )
                      : tr(
                          `発信側は第${a.rev}版。受信側はまだ受信していません。`,
                          `The source has v${a.rev}. Nothing has reached the receiver yet.`,
                        )
                    : a.zone
                      ? tr(
                          `両方の装置で区画 ${a.zone} の第${a.rev}版が記録されています。`,
                          `Both devices show zone ${a.zone}, v${a.rev}.`,
                        )
                      : tr(
                          "両方の装置で表示を終了しました。",
                          "Both devices have cleared this track.",
                        )}
          </p>
          {packet && (
            <button className="ob-jump" onClick={() => go(packet.sent)}>
              {tr(
                `直近の発信　${packet.sent}秒へ →`,
                `Last sent · ${packet.sent}s →`,
              )}
            </button>
          )}
        </div>
        <div className="ob-tip">
          {tr(
            "ドラッグで回転　Shift ＋ ドラッグで移動",
            "Drag to orbit · Shift-drag to pan",
          )}
          <br />
          {tr(
            "「斜め」でカメラを初期位置に戻す",
            "Select Tilt to reset the camera",
          )}
        </div>
      </section>
      <div className="orb-source">
        <span>
          {tr(
            "3D地図　地形・機体は強調表示",
            "3D map · Terrain and aircraft exaggerated",
          )}
        </span>
        <span>
          <a
            href="https://maps.gsi.go.jp/development/ichiran.html"
            target="_blank"
            rel="noreferrer"
          >
            {tr(
              "国土地理院「白地図」「陰影起伏図」",
              "GSI Japan blank map and hillshade",
            )}
          </a>
          {tr("・", " · ")}
          <a
            href="https://doi.org/10.25921/fd45-gt74"
            target="_blank"
            rel="noreferrer"
          >
            NOAA ETOPO 2022
          </a>
          {tr("・", " · ")}
          <a
            href="https://www.naturalearthdata.com/"
            target="_blank"
            rel="noreferrer"
          >
            Natural Earth
          </a>{" "}
          {tr("を加工", "(adapted)")}
        </span>
      </div>
    </div>
  );
}
