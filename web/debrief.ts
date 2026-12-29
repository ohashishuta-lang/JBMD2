// Derive both views from the same completed exercise, never from the playback
// cursor. A late response is evidence for review, not a submitted report.
import { language, tr } from "./i18n.ts";
import {
  eventLabels,
  labels,
  outcome,
  profiles,
  type Session,
  type Result,
  type Round,
} from "./team.ts";

function response(r: Round) {
  const q = r.query;
  if (!q) return tr("照会なし", "No request");
  if (q.status === "failed") return tr("失敗 · 応答なし", "Failed · No reply");
  const status =
    q.status === "late" ? tr("遅着", "Late") : tr("期限内", "On time");
  return tr(
    `${status} · ${q.at}秒に回答（待ち${q.wait}秒）`,
    `${status} · ${q.at} s (waited ${q.wait} s)`,
  );
}

function lesson(r: Round) {
  const hasLatest = r.received?.rev === r.current.rev;
  if (r.query?.status === "late")
    return tr(
      `回答は締切の${r.query.at! - r.t - 1}秒後に届きました。確認時と回答時の表示を比べましょう。`,
      `The reply arrived ${r.query.at! - r.t - 1} s after the deadline. Compare what the desk saw at the deadline and when the reply arrived.`,
    );
  if (r.query?.status === "failed")
    return hasLatest
      ? tr(
          "照会に失敗しました。受信済みの版をそのまま渡した場合と比べましょう。",
          "No reply came. Try forwarding the report you already had and compare the result.",
        )
      : tr(
          "照会に失敗しました。受信席の手元にどの情報が残っていたか確認しましょう。",
          "No reply came. Check what information the receiving desk still had.",
        );
  if (r.send === "defer")
    return r.received
      ? tr(
          "受信した報告を保留しました。どの情報があれば転送できたか話し合いましょう。",
          "The receiving desk withheld the report. What information would have helped them forward it?",
        )
      : tr(
          "受信席に報告が届かず、保留しました。照会した場合との差を確認しましょう。",
          "The receiving desk had no report to forward. Try requesting an update instead.",
        );
  if (!r.valid)
    return tr(
      `転送した版は発信元より${r.current.rev - r.submitted!.rev}版古いものでした。受信時刻と発信時刻を比べましょう。`,
      `The forwarded report (v${r.submitted!.rev}) was behind the source (v${r.current.rev}). Compare when it was sent and when it arrived.`,
    );
  if (r.review === "hold")
    return tr(
      "最新版を確認した上で見送りました。判断の理由を両席で共有しましょう。",
      "The decision desk chose to hold despite having the latest report. Discuss why with the other desk.",
    );
  if (r.query && !hasLatest)
    return tr(
      "照会で最新版が間に合いました。受信席と確認席で見えていた報告を比べましょう。",
      "The update arrived in time. Compare the reports each desk could see.",
    );
  return tr(
    "両席で最新版がそろいました。どの時点で版の一致を確認できたか振り返りましょう。",
    "Both desks had the latest report. When could they first verify that the versions matched?",
  );
}

export function buildDebrief(session: Session, { rounds }: Result) {
  if (session.actions.length !== 6 || rounds.some((r) => !r.review || !r.send))
    throw Error(
      tr(
        "全場面の判断を終えてから振り返れます。",
        "Complete all rounds to view the debrief.",
      ),
    );

  const count = (pred: (r: Round) => boolean) => rounds.filter(pred).length;
  const requested = count((r) => !!r.query);
  const onTime = count((r) => r.query?.status === "on_time");
  const late = count((r) => r.query?.status === "late");
  const held = count((r) => r.review === "hold");
  const optional = count((r) => r.review === "hold" && r.valid);
  const received = count((r) => r.received?.rev === r.current.rev);
  const delivered = count((r) => r.valid);
  const missing = count((r) => !r.received);
  const absent = count((r) => !r.submitted);
  const total = rounds.length;
  const metrics = [
    {
      label: tr("受信席に最新版", "Latest at receiving desk"),
      value: `${received} / ${total}`,
      detail: tr(
        `旧版 ${total - received - missing} · 未着 ${missing}`,
        `Outdated ${total - received - missing} · Missing ${missing}`,
      ),
    },
    {
      label: tr("確認席に最新版", "Latest at decision desk"),
      value: `${delivered} / ${total}`,
      detail: tr(
        `旧版 ${total - delivered - absent} · 報告なし ${absent}`,
        `Outdated ${total - delivered - absent} · Missing ${absent}`,
      ),
    },
    {
      label: tr("期限内の照会回答", "Replies on time"),
      value: requested
        ? `${onTime} / ${requested}`
        : tr("照会なし", "No request"),
      detail: requested
        ? tr(
            `遅着 ${late} · 失敗 ${requested - onTime - late}`,
            `Late ${late} · Failed ${requested - onTime - late}`,
          )
        : tr("転送または保留", "Forwarded or withheld"),
    },
    {
      label: tr("見送り", "Decisions to hold"),
      value: `${held} / ${total}`,
      detail: tr(
        `確認不可 ${held - optional} · 任意 ${optional}`,
        `Unverified ${held - optional} · By choice ${optional}`,
      ),
    },
  ];
  const entries = rounds.map((r) => {
    const event = session.events?.find((e) => e.round === r.i);
    const fields = [
      [
        tr("教官設定", "Instructor event"),
        event
          ? `${eventLabels[event.kind]} · ${event.step ? tr(event.step + "操作後", "after step " + event.step) : tr("初期設定", "at start")}`
          : tr("なし", "None"),
      ],
      [
        tr(`受信席 · ${r.t}秒`, `Receiving desk · ${r.t} s`),
        `${r.received ? "v" + r.received.rev : tr("未着", "Missing")} · ${labels[r.send!]}`,
      ],
      [tr("照会結果", "Reply"), response(r)],
      [
        tr(`確認席 · ${r.t + 1}秒`, `Decision desk · ${r.t + 1} s`),
        `${r.submitted ? "v" + r.submitted.rev : tr("報告なし", "No report")}${tr(" ／ 発信元 v", " / Source v")}${r.current.rev}`,
      ],
      [tr("判断", "Decision"), labels[r.review!]],
    ];
    return {
      id: r.id,
      status: outcome(r),
      valid: r.valid,
      fields,
      lesson: lesson(r),
    };
  });
  const separator = tr("　·　", " · ");
  return {
    meta: `${session.events?.length ? tr("基本回線　", "Base link · ") : ""}${profiles[session.profile].label}${separator}${tr("シード", "Seed")} ${session.seed}${separator}${session.legacy ? tr("v0.9 互換", "v0.9 legacy") : "v1.1.0"}`,
    metrics,
    entries,
    note: tr(
      "各時刻は演習開始からの秒数です。照会の締切は確認席の判断時刻です。遅着した回答は判断に含めません。合成データを使った情報共有演習です。実際の装備の性能を示しません。",
      "Times are in seconds from the start of the exercise. Only replies received by the decision deadline count. All reports are simulated. Results do not measure real equipment performance.",
    ),
  };
}

// Text nodes only. No application bundle, external resources or raw session data.
const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export function debriefHTML(report: ReturnType<typeof buildDebrief>) {
  const metrics = report.metrics
    .map(
      (m) =>
        `<div>${escape(m.label)}<strong>${escape(m.value)}</strong><small>${escape(m.detail)}</small></div>`,
    )
    .join("");
  const entries = report.entries
    .map((entry) => {
      const rows = entry.fields
        .map(([k, v]) => `<dt>${escape(k)}</dt><dd>${escape(v)}</dd>`)
        .join("");
      return `<section><h2>${escape(entry.id)}${tr("　", " · ")}${escape(entry.status)}</h2><dl>${rows}</dl><p>${escape(entry.lesson)}</p></section>`;
    })
    .join("");
  return `<!doctype html>
<html lang="${language()}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>JBMD2 ${tr("合同演習 · 振り返りレポート", "Team exercise · Debrief report")}</title>
<style>
body{max-width:54rem;margin:2rem auto;padding:0 4%;font:14px/1.6 system-ui,sans-serif;color:#15293e;font-variant-numeric:tabular-nums}
h1{font-size:1.6em;margin:0}h2{font-size:1.14em;margin:0;color:#125681}
aside{display:grid;grid-template-columns:repeat(4,1fr);gap:.9em;border-top:3px solid #125681;padding:1em 0}
strong{display:block;font-size:1.45em}
section{border-top:1px solid #a1adba;padding:1em 0;break-inside:avoid}
dl{display:grid;grid-template-columns:9em auto;margin:.5em 0}dt,small,footer{color:#465c71}dd{margin:0}p{margin:.3em 0}
section p{border-left:3px solid #125681;padding-left:.7em}
footer{border-top:1px solid #a1adba;padding-top:1em;font-size:.85em}
@media screen and (max-width:640px){aside{grid-template-columns:1fr 1fr}dl{grid-template-columns:7.5em auto}}
@page{size:A4;margin:16mm}
@media print{body{margin:0;padding:0;font-size:10pt}}
</style></head>
<body><h1>${tr("合同演習　振り返りレポート", "Team exercise · Debrief report")}</h1>
<p>JBMD2${tr("　·　", " · ")}${escape(report.meta)}</p><aside>${metrics}</aside>
${entries}<footer>${escape(report.note)}</footer></body></html>`;
}
