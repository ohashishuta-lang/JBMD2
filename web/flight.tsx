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
const views: [Layer, string][] = [
  ["control", "統制"],
  ["source", "発信 A"],
  ["receiver", "受信 B"],
];
const angles: [Angle, string][] = [
  ["wide", "斜め"],
  ["over", "俯瞰"],
  ["follow", "追従"],
  ["world", "地球"],
];
const short = (v?: Track) => (!v ? "—" : (v.zone ?? "終了") + " · v" + v.rev);
export function Flight({
  frames,
  time,
  liveSpeed,
  focus,
  select,
  flat,
  go,
}: Props) {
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
  }, [frames, time, liveSpeed, layer, focus, trails]);
  return (
    <div className="flight">
      <div className="orbit">
        <div className="orbit-host" ref={host} />
        {state === "loading" && (
          <div className="scene-cover">地形を読み込み中…</div>
        )}
        {state === "failed" && (
          <div className="scene-cover" role="alert">
            <strong>3D表示を開始できません</strong>
            <span>WebGL 2 または地図データをご確認ください。</span>
            <button
              onClick={() => {
                setAngle("wide");
                status("loading");
                retry((n) => n + 1);
              }}
            >
              再試行
            </button>
            <button onClick={flat}>2D地図に切り替え</button>
          </div>
        )}
        <div className="orbit-mode" aria-label="3Dの表示内容">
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
        <div className="orbit-angle" aria-label="カメラ">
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
            aria-label="3D拡大"
          >
            ＋
          </button>
          <button onClick={() => api.current?.magnify(0.8)} aria-label="3D縮小">
            −
          </button>
        </div>
        <div className="orbit-caption">
          <b>
            {layer === "control"
              ? "統制用の架空飛行"
              : layer === "source"
                ? "発信された区画"
                : "受信機が返した区画"}
          </b>
          <span>
            {layer === "receiver" && conflict
              ? "判定と状態が不整合"
              : layer === "receiver" && !subject
                ? b?.zone === null
                  ? "選択中の航跡は終了済み"
                  : "選択中の航跡は未受信"
                : angle === "follow" && !subject
                  ? "選択した航跡がないため広域表示"
                  : layer === "control"
                    ? "位置・高度は演出用"
                    : "破線は区画の更新順"}
          </span>
        </div>
        <button
          className="orbit-tail"
          aria-pressed={trails}
          onClick={() => setTrails((v) => !v)}
        >
          軌跡 {trails ? "ON" : "OFF"}
        </button>
      </div>
      <section className="observer">
        <div className="ob-head">
          <b>航跡一覧</b>
          <span>{poses.length} 件を表示</span>
        </div>
        <div className="ob-row ob-cols">
          <span>航跡</span>
          <span>発信 A</span>
          <span>受信 B</span>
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
                {dest ? short(dest) : "未受信"}
              </span>
            </button>
          );
        })}
        {unknown.length > 0 && (
          <div className="ob-extra fail" role="alert">
            演習外の受信ID（3D対象外） {unknown.join("、")}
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
                ? "判定と状態が不整合"
                : mismatch
                  ? "期待値と不一致"
                  : different
                    ? "発受信に差"
                    : !a
                      ? "発信前"
                      : !a.zone
                        ? "終了済み"
                        : "発受信が一致"}
            </strong>
          </div>
          <p>
            {conflict
              ? "採否の履歴と受信機が返した状態が食い違っています。受信側の表示は返された状態を優先します。"
              : !a
                ? "この時刻までに発信はありません。"
                : mismatch
                  ? !b ||
                    !expected ||
                    !b.zone ||
                    (expected.zone && b.rev >= expected.rev)
                    ? "受信状態が期待値 " + short(expected) + " と異なります。"
                    : !a.zone && b?.zone && expected?.zone === null
                      ? "終了後に旧版を採用し、航跡が復活しました。"
                      : "受信側が古い版に戻りました。期待値は " +
                        short(expected) +
                        " です。"
                  : different
                    ? "発信側は第" +
                      a.rev +
                      "版。受信側は" +
                      (b
                        ? "第" + b.rev + "版を保持しています。"
                        : "まだ受信していません。")
                    : a.zone
                      ? "両方の装置で区画 " +
                        a.zone +
                        " の第" +
                        a.rev +
                        "版が記録されています。"
                      : "両方の装置で表示を終了しました。"}
          </p>
          {packet && (
            <button className="ob-jump" onClick={() => go(packet.sent)}>
              直近の発信　{packet.sent}秒へ →
            </button>
          )}
        </div>
        <div className="ob-tip">
          ドラッグで回転　Shift ＋ ドラッグで移動
          <br />
          「斜め」でカメラを初期位置に戻す
        </div>
      </section>
      <div className="orb-source">
        <span>3D地図　地形・機体は強調表示</span>
        <span>
          <a
            href="https://maps.gsi.go.jp/development/ichiran.html"
            target="_blank"
            rel="noreferrer"
          >
            国土地理院「白地図」「陰影起伏図」
          </a>
          ・
          <a
            href="https://doi.org/10.25921/fd45-gt74"
            target="_blank"
            rel="noreferrer"
          >
            NOAA ETOPO 2022
          </a>
          ・
          <a
            href="https://www.naturalearthdata.com/"
            target="_blank"
            rel="noreferrer"
          >
            Natural Earth
          </a>{" "}
          を加工
        </span>
      </div>
    </div>
  );
}
