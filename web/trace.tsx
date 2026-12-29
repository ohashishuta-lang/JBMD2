import React from "react";
import type { Frame, Msg } from "./chart";
import "./trace.css";

type Arrival = {
  at: number;
  attempt: number;
  decision: string;
  expected: string;
  prior?: Msg;
};

const labels: Record<string, string> = {
  apply: "採用",
  stale: "旧版棄却",
  duplicate: "重複",
};

// Only the observed prefix is available here. Associate decisions by position
// before filtering by track, including multiple arrivals in the same tick.
function trackHistory(frames: Frame[], focus: string) {
  const reports = new Map<number, { message: Msg; arrivals: Arrival[] }>();
  let prior: Msg | undefined;
  for (const frame of frames) {
    for (const message of frame.emitted) {
      if (message.id === focus)
        reports.set(message.seq, { message, arrivals: [] });
    }
    frame.delivered.forEach((message, index) => {
      if (message.id !== focus) return;
      const expected = frame.expected.decisions[index];
      reports.get(message.seq)?.arrivals.push({
        at: message.at,
        attempt: message.attempt,
        decision: frame.decisions[index],
        expected,
        prior,
      });
      if (expected === "apply") prior = message;
    });
  }
  return [...reports.values()];
}

function explanation(message: Msg, arrival: Arrival) {
  const { expected, decision, prior } = arrival;
  if (expected === "duplicate") return `第${message.rev}版は同じ内容で受信済み`;
  if (expected === "stale" && prior) {
    const newer = `第${prior.rev}版${prior.zone === null ? "で終了" : "を受信"}済み`;
    return decision === "apply" ? newer + "。旧版を誤採用" : newer;
  }
  if (expected !== decision) return "判定が期待値と異なります";
  if (message.zone === null) return "航跡の終了を通知";
  return prior ? `第${prior.rev}版から更新` : "初回の採用";
}

function Transit({
  sent,
  until,
  arrived,
}: {
  sent: number;
  until: number;
  arrived: boolean;
}) {
  return (
    <span className="rt-rail" aria-hidden="true">
      {Array.from({ length: 21 }, (_, tick) => {
        const end = arrived && tick === until;
        const part =
          tick === sent
            ? "start"
            : end
              ? "end"
              : tick > sent && tick <= until
                ? "moving"
                : undefined;
        return <i key={tick} data-part={part} />;
      })}
    </span>
  );
}

export function ReportTrace({
  frames,
  focus,
  go,
  complete,
}: {
  frames: Frame[];
  focus: string;
  go: (tick: number) => void;
  complete: boolean;
}) {
  const reports = trackHistory(frames, focus);
  const tick = frames.at(-1)?.tick ?? 0;
  const count = reports.reduce((n, r) => n + r.arrivals.length, 0);
  const time = (at: number, label: string) => (
    <button
      type="button"
      onClick={() => go(at)}
      aria-label={`${label}時刻の${at}秒へ移動`}
    >
      {String(at).padStart(2, "0")}秒
    </button>
  );
  return (
    <section className="rt-panel" aria-label={`${focus}の報告経路`}>
      <h2>
        <b>
          報告の追跡 <code>{focus}</code>
        </b>
        <span>
          {tick}秒時点　発信 {reports.length} 件　受信 {count} 件
        </span>
      </h2>
      {reports.length === 0 ? (
        <p>この時点までに選択した航跡の発信記録はありません。</p>
      ) : (
        <>
          <div className="rt-line rt-guide" aria-hidden="true">
            <span>連番・内容</span>
            <span>発信</span>
            <span className="rt-scale">
              <span>0秒</span>
              <span>10秒</span>
              <span>20秒</span>
            </span>
            <span>受信・回数</span>
            <span>遅延</span>
            <span>判定 ／ 期待値</span>
            <span>判定の根拠</span>
          </div>
          <ol>
            {reports.flatMap(({ message: m, arrivals }) => {
              const attempts = arrivals.length ? arrivals : [null];
              return attempts.map((a) => (
                <li
                  key={`${m.seq}-${a?.attempt ?? 0}`}
                  className="rt-line"
                  data-error={!!a && a.decision !== a.expected}
                >
                  <span className="rt-msg">
                    <code>#{String(m.seq).padStart(2, "0")}</code>第{m.rev}版　
                    {m.zone === null ? "終了" : "区画 " + m.zone}
                  </span>
                  <span className="rt-from">
                    <small>発信</small>
                    {time(m.sent, "発信")}
                  </span>
                  <Transit sent={m.sent} until={a?.at ?? tick} arrived={!!a} />
                  <span className="rt-to">
                    {a ? (
                      <>
                        <small>受信</small>
                        {time(a.at, "受信")}
                        {a.attempt}回目
                      </>
                    ) : complete ? (
                      "欠落"
                    ) : (
                      "未着"
                    )}
                  </span>
                  <span className="rt-lag">
                    <small>遅延 </small>
                    {a ? a.at - m.sent + "秒" : "—"}
                  </span>
                  <span className="rt-result">
                    {a ? (
                      <>
                        <small>判定 </small>
                        <strong>{labels[a.decision]}</strong>
                        {" ／ "}
                        <small>期待 </small>
                        {labels[a.expected]}
                      </>
                    ) : (
                      "判定なし"
                    )}
                  </span>
                  <span className="rt-why">
                    {a
                      ? explanation(m, a)
                      : complete
                        ? "演習終了まで受信なし"
                        : `${tick}秒まで受信なし`}
                  </span>
                </li>
              ));
            })}
          </ol>
        </>
      )}
    </section>
  );
}
