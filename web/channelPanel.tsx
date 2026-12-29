import React, { useMemo, useState } from "react";
import {
  simulate,
  transmit,
  type Config,
  type Packet,
  type Run,
} from "./experiment";
import {
  compareChannel,
  pairedTrials,
  channelCsv,
  type ChannelReport,
} from "./channel";
import { Glyph } from "./icons";
import "./channel.css";

type Props = {
  config: Config;
  run?: Run;
  seek: (time: number, index?: number) => void;
};
const stamp = (t: number) =>
  [Math.floor(t / 60), t % 60].map((x) => String(x).padStart(2, "0")).join(":");
const version = (packet?: Packet) =>
  packet ? "v" + packet.rev + (packet.point ? "" : " 終了") : "未着";
const seconds = (n: number | null) => (n === null ? "—" : n + " 秒");
function exportCsv(report: ChannelReport) {
  const link = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([channelCsv(report)], { type: "text/csv;charset=utf-8" }),
  );
  link.href = url;
  link.download = "JBMD2-receivers-" + report.c.seed + ".csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const bands = [
  ["strict", "版管理あり"],
  ["last", "到着順"],
  ["split", "方式間の差"],
] as const;
const Timeline = React.memo(function Timeline({
  report,
}: {
  report: ChannelReport;
}) {
  const { rows, c } = report;
  const max = Math.max(
    1,
    ...rows.map((r) =>
      Math.max(r.strict.length, r.last.length, r.split.length),
    ),
  );
  return (
    <>
      {bands.map(([key, label]) => (
        <div key={key} className={"ch-line ch-" + key}>
          <span>{label}</span>
          <svg
            aria-hidden="true"
            viewBox={"0 0 " + c.duration + " 20"}
            preserveAspectRatio="none"
          >
            <path
              d={rows
                .map((row) => {
                  const count = row[key].length;
                  return count
                    ? "M" +
                        row.t +
                        " 20v-" +
                        Math.max(1, (20 * count) / max) +
                        "h1V20Z"
                    : "";
                })
                .join("")}
            />
          </svg>
          <b>{seconds(key === "split" ? report.split : report.gap[key])}</b>
        </div>
      ))}
      <div className="ch-ticks">
        {[0, 1, 2, 3].map((n) => (
          <span key={n} style={{ left: (n * 100) / 3 + "%" }}>
            {stamp((n * c.duration) / 3)}
          </span>
        ))}
      </div>
    </>
  );
});

function Inspector({
  report,
  seek,
}: {
  report: ChannelReport;
  seek: Props["seek"];
}) {
  const { c, starts, rows } = report;
  const [t, setTime] = useState(starts[0] ?? 0);
  const row = rows[t];
  function change(time: number) {
    setTime(time);
    seek(time, rows[time].index);
  }
  const prev = starts.filter((at) => at < t).at(-1);
  const next = starts.find((at) => at > t);
  const desc =
    stamp(t) +
    "　版管理あり " +
    row.strict.length +
    " 機、到着順 " +
    row.last.length +
    " 機、方式間の差 " +
    row.split.length +
    " 機";
  return (
    <>
      <div className="ch-plot">
        <Timeline report={report} />
        <div className="ch-hit">
          <i style={{ left: ((t + 0.5) * 100) / c.duration + "%" }} />
          <input
            type="range"
            aria-label="受信方式を比較する時刻"
            aria-valuetext={desc}
            min={0}
            max={c.duration - 1}
            value={t}
            style={{
              width: 100 - 100 / c.duration + "%",
              left: 50 / c.duration + "%",
            }}
            onChange={(e) => change(Number(e.target.value))}
          />
        </div>
      </div>
      <div className="ch-detail">
        <button
          aria-label="前の差分区間"
          disabled={prev === undefined}
          onClick={() => change(prev!)}
        >
          <Glyph name="back" size={14} />
        </button>
        <strong>{stamp(t)}</strong>
        <button
          aria-label="次の差分区間"
          disabled={next === undefined}
          onClick={() => change(next!)}
        >
          <Glyph name="next" size={14} />
        </button>
        <div className="ch-versions" aria-live="polite">
          {row.index === undefined ? (
            <span>発信と両方式の版が一致</span>
          ) : (
            <>
              <b>{report.ids[row.index]}</b>
              <span>発信　{version(row.source)}</span>
              <span className="ch-strict">版管理あり　{version(row.a)}</span>
              <span className="ch-last">到着順　{version(row.b)}</span>
            </>
          )}
        </div>
        <button
          onClick={(e) => {
            change(t);
            const board = e.currentTarget
              .closest(".lf")
              ?.querySelector(".lf-board");
            board
              ?.querySelector<HTMLInputElement>('input[type="range"]')
              ?.focus({ preventScroll: true });
            board?.scrollIntoView({ block: "start" });
          }}
        >
          <Glyph name="inspect" size={15} />
          地図で確認
        </button>
      </div>
    </>
  );
}

export function ChannelPanel({ config, run, seek }: Props) {
  const [report, pair] = useMemo(() => {
    const current = run ?? simulate(config);
    return [
      compareChannel(config, current, transmit),
      pairedTrials(config, current.reports, transmit),
    ] as const;
  }, [config, run]);
  const { gap, delay } = report;
  const diff = gap.last - gap.strict;
  return (
    <section className="lf-box ch-panel" aria-label="受信方式の比較">
      <div className="lf-flex">
        <h2>受信方式の比較</h2>
        <span className="ch-effect">
          {diff === 0
            ? "不一致時間は同じ"
            : "版管理で不一致が " +
              Math.abs(diff) +
              " 秒" +
              (diff > 0 ? "短縮" : "延長")}
        </span>
        <button onClick={() => exportCsv(report)}>
          <Glyph name="file" size={14} />
          秒別CSVを保存
        </button>
      </div>
      <div className="ch-body">
        <div>
          <p>
            上の2段は発信と版が異なる機数、下段は両方式で版が異なる機数。右端は1機以上で差があった合計時間です。
          </p>
          <Inspector key={JSON.stringify(config)} report={report} seek={seek} />
          <small>
            グラフで時刻を選択。左右のボタンで
            {report.split ? "方式間の差" : "発信との不一致"}
            が始まる時刻に移動。地図では
            {config.policy === "strict" ? "版管理あり" : "到着順"}
            の受信記録を確認できます。
          </small>
        </div>
        <div className="ch-side">
          <h3>初回到着までの遅延</h3>
          <div className="ch-stats">
            <span>
              50%点<b>{seconds(delay.p50)}</b>
            </span>
            <span>
              95%点<b>{seconds(delay.p95)}</b>
            </span>
            <span>
              到着／発信
              <b>
                {delay.count} / {report.total}
              </b>
            </span>
          </div>
          <small>終了時刻までに届いた報告を各版1回ずつ集計。</small>
          <h3>配信の抽選を変えて{pair.count}回比較</h3>
          <p>
            両方式に同じ報告を同時に配信。版管理で不一致時間が短くなった試行は{" "}
            <b>{pair.shorter} 回</b>
            、同じ試行は {pair.equal} 回、長くなった試行は {pair.longer} 回。
          </p>
          <small>平均差（版管理 − 到着順）　{pair.mean.toFixed(2)} 秒</small>
        </div>
      </div>
    </section>
  );
}
