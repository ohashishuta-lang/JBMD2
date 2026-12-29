// Derive both views from the same completed exercise, never from the playback
// cursor. A late response is evidence for review, not a submitted report.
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
  if (!q) return "照会なし";
  if (q.status === "failed") return "失敗 · 応答なし";
  const status = q.status === "late" ? "遅着" : "期限内";
  return `${status} · ${q.at}秒に回答（待ち${q.wait}秒）`;
}

function lesson(r: Round) {
  const hasLatest = r.received?.rev === r.current.rev;
  if (r.query?.status === "late")
    return `回答は締切の${r.query.at! - r.t - 1}秒後に届きました。確認時と回答時の表示を比べましょう。`;
  if (r.query?.status === "failed")
    return hasLatest
      ? "照会に失敗しました。受信済みの版をそのまま渡した場合と比べましょう。"
      : "照会に失敗しました。受信席の手元にどの情報が残っていたか確認しましょう。";
  if (r.send === "defer")
    return r.received
      ? "受信した報告を保留しました。どの情報があれば転送できたか話し合いましょう。"
      : "受信席に報告が届かず、保留しました。照会した場合との差を確認しましょう。";
  if (!r.valid)
    return `転送した版は発信元より${r.current.rev - r.submitted!.rev}版古いものでした。受信時刻と発信時刻を比べましょう。`;
  if (r.review === "hold")
    return "最新版を確認した上で見送りました。判断の理由を両席で共有しましょう。";
  if (r.query && !hasLatest)
    return "照会で最新版が間に合いました。受信席と確認席で見えていた報告を比べましょう。";
  return "両席で最新版がそろいました。どの時点で版の一致を確認できたか振り返りましょう。";
}

export function buildDebrief(session: Session, { rounds }: Result) {
  if (session.actions.length !== 6 || rounds.some((r) => !r.review || !r.send))
    throw Error("全場面の判断を終えてから振り返れます。");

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
      label: "受信席に最新版",
      value: `${received} / ${total}`,
      detail: `旧版 ${total - received - missing} · 未着 ${missing}`,
    },
    {
      label: "確認席に最新版",
      value: `${delivered} / ${total}`,
      detail: `旧版 ${total - delivered - absent} · 報告なし ${absent}`,
    },
    {
      label: "期限内の照会回答",
      value: requested ? `${onTime} / ${requested}` : "照会なし",
      detail: requested
        ? `遅着 ${late} · 失敗 ${requested - onTime - late}`
        : "転送または保留",
    },
    {
      label: "見送り",
      value: `${held} / ${total}`,
      detail: `確認不可 ${held - optional} · 任意 ${optional}`,
    },
  ];
  const entries = rounds.map((r) => {
    const event = session.events?.find((e) => e.round === r.i);
    const fields = [
      [
        "教官設定",
        event
          ? `${eventLabels[event.kind]} · ${event.step ? event.step + "操作後" : "初期設定"}`
          : "なし",
      ],
      [
        `受信席 · ${r.t}秒`,
        `${r.received ? "v" + r.received.rev : "未着"} · ${labels[r.send!]}`,
      ],
      ["照会結果", response(r)],
      [
        `確認席 · ${r.t + 1}秒`,
        `${r.submitted ? "v" + r.submitted.rev : "報告なし"} ／ 発信元 v${r.current.rev}`,
      ],
      ["判断", labels[r.review!]],
    ];
    return {
      id: r.id,
      status: outcome(r),
      valid: r.valid,
      fields,
      lesson: lesson(r),
    };
  });
  return {
    meta: `${profiles[session.profile].label}　·　シード ${session.seed}　·　${session.legacy ? "v0.9 互換" : "v1.0"}`,
    metrics,
    entries,
    note: "各時刻は演習開始からの秒数です。照会の締切は確認席の判断時刻です。遅着した回答は判断に含めません。合成データを使った情報共有演習です。実際の装備の性能を示しません。",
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
      return `<section><h2>${escape(entry.id)}　${escape(entry.status)}</h2><dl>${rows}</dl><p>${escape(entry.lesson)}</p></section>`;
    })
    .join("");
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>JBMD2 合同演習 · 振り返りレポート</title>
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
<body><h1>合同演習　振り返りレポート</h1>
<p>JBMD2　·　${escape(report.meta)}</p><aside>${metrics}</aside>
${entries}<footer>${escape(report.note)}</footer></body></html>`;
}
