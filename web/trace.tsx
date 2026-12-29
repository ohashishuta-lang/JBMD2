import { tr } from "./i18n.ts";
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

export const decisionLabels: Record<string, string> = {
  get apply() {
    return tr("採用", "Applied");
  },
  get stale() {
    return tr("旧版棄却", "Stale");
  },
  get duplicate() {
    return tr("重複", "Duplicate");
  },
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
  if (expected === "duplicate")
    return tr(
      `第${message.rev}版は同じ内容で受信済み`,
      `Already received v${message.rev}`,
    );
  if (expected === "stale" && prior) {
    const newer = tr(
      `第${prior.rev}版${prior.zone === null ? "で終了" : "を受信"}済み`,
      prior.zone === null
        ? `Ended at v${prior.rev}`
        : `Already at v${prior.rev}`,
    );
    return decision === "apply"
      ? newer + tr("。旧版を誤採用", ". Older revision applied in error")
      : newer;
  }
  if (expected !== decision)
    return tr("判定が期待値と異なります", "Unexpected decision");
  if (message.zone === null) return tr("航跡の終了を通知", "Track ended");
  return prior
    ? tr(`第${prior.rev}版から更新`, `Updated from v${prior.rev}`)
    : tr("初回の採用", "First report applied");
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
      aria-label={tr(
        `${label}時刻の${at}秒へ移動`,
        `Jump to ${at}s · ${label}`,
      )}
    >
      {String(at).padStart(2, "0")}
      {tr("秒", "s")}
    </button>
  );
  return (
    <section
      className="rt-panel"
      aria-label={tr(`${focus}の報告経路`, `Report history for ${focus}`)}
    >
      <h2>
        <b>
          {tr("報告の追跡", "Report history")} <code>{focus}</code>
        </b>
        <span>
          {tr(
            `${tick}秒時点　発信 ${reports.length} 件　受信 ${count} 件`,
            `${tick}s · ${reports.length} sent · ${count} received`,
          )}
        </span>
      </h2>
      {reports.length === 0 ? (
        <p>
          {tr(
            "この時点までに選択した航跡の発信記録はありません。",
            "No reports sent for this track yet.",
          )}
        </p>
      ) : (
        <>
          <div className="rt-line rt-guide" aria-hidden="true">
            <span>{tr("連番・内容", "Seq. / Report")}</span>
            <span>{tr("発信", "Sent")}</span>
            <span className="rt-scale">
              <span>{tr("0秒", "0s")}</span>
              <span>{tr("10秒", "10s")}</span>
              <span>{tr("20秒", "20s")}</span>
            </span>
            <span>{tr("受信・回数", "Arrival / Copy")}</span>
            <span>{tr("遅延", "Delay")}</span>
            <span>{tr("判定 ／ 期待値", "Actual / Expected")}</span>
            <span>{tr("判定の根拠", "Reason")}</span>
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
                    <code>#{String(m.seq).padStart(2, "0")}</code>
                    {tr(`第${m.rev}版　`, `v${m.rev} · `)}
                    {m.zone === null
                      ? tr("終了", "Ended")
                      : tr("区画 ", "Zone ") + m.zone}
                  </span>
                  <span className="rt-from">
                    <small>{tr("発信", "Sent")}</small>
                    {time(m.sent, tr("発信", "Sent"))}
                  </span>
                  <Transit sent={m.sent} until={a?.at ?? tick} arrived={!!a} />
                  <span className="rt-to">
                    {a ? (
                      <>
                        <small>{tr("受信", "Received")}</small>
                        {time(a.at, tr("受信", "Received"))}
                        {tr(`${a.attempt}回目`, `#${a.attempt}`)}
                      </>
                    ) : complete ? (
                      tr("欠落", "Lost")
                    ) : (
                      tr("未着", "Pending")
                    )}
                  </span>
                  <span className="rt-lag">
                    <small>{tr("遅延", "Delay")} </small>
                    {a ? a.at - m.sent + tr("秒", "s") : "—"}
                  </span>
                  <span className="rt-result">
                    {a ? (
                      <>
                        <small>{tr("判定", "Decision")} </small>
                        <strong>{decisionLabels[a.decision]}</strong>
                        {tr(" ／ ", " / ")}
                        <small>{tr("期待", "Expected")} </small>
                        {decisionLabels[a.expected]}
                      </>
                    ) : (
                      tr("判定なし", "No decision")
                    )}
                  </span>
                  <span className="rt-why">
                    {a
                      ? explanation(m, a)
                      : complete
                        ? tr("演習終了まで受信なし", "Missing at end of run")
                        : tr(`${tick}秒まで受信なし`, `No arrival by ${tick}s`)}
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
