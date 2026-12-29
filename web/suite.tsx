import React, { useRef, useState } from "react";

type Row = {
  case: string;
  baseline: string | null;
  candidate: string | null;
  baseline_status: string;
  candidate_status: string;
  status: string;
  changed: number[] | null;
  decision_ticks: number[];
  failed_ticks: number[];
  reason: string;
};
export type Suite = {
  id: string;
  total: number;
  rows: Row[];
  status: string;
};
type Verified = {
  run: string;
  case: string;
  version: string;
  status: string;
  receiver: string;
  frames: number;
  failed_ticks: number[];
};
const names: Record<string, string> = {
  passed: "合格",
  failed: "不合格",
  running: "記録中",
  incomplete: "未完了",
  skipped: "未実施",
};
const seconds = (ticks: number[]) =>
  ticks.length ? ticks.join("・") + " 秒" : "なし";

function VerifyZip() {
  const filePicker = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<Verified>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function verify(file: File) {
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      if (file.size > 4 * 1024 * 1024)
        throw Error("4 MiB以下の試行ZIPを選んでください。");
      const response = await fetch("/api/verify", {
        method: "POST",
        headers: { "X-JBMD": "1", "Content-Type": "application/zip" },
        body: file,
      });
      const checked = await response.json();
      if (!response.ok)
        throw Error(
          typeof checked.detail === "string"
            ? checked.detail
            : "試行ZIPを確認できません。",
        );
      setResult(checked);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="report zip">
      <div className="row">
        <div>
          <b>保存した試行を検証</b>
          <small>
            「記録を保存」で取得したZIPをこの端末で照合します。履歴には追加しません。
          </small>
        </div>
        <span className="filler" />
        <input
          type="file"
          hidden
          accept=".zip,application/zip"
          aria-label="検証するZIP"
          ref={filePicker}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void verify(file);
          }}
        />
        <button disabled={busy} onClick={() => filePicker.current?.click()}>
          {busy ? "検証中…" : "ZIPを選択"}
        </button>
      </div>
      {error && (
        <p role="alert">
          <span className="fail">検証できません　{error}</span>
        </p>
      )}
      {result && (
        <p role="status">
          <strong className="ok">記録の整合性を確認</strong>
          {"　"}
          {result.case} / {result.receiver}　v{result.version}　{result.frames}
          刻み　試行結果
          <strong className={result.status === "failed" ? "fail" : ""}>
            {" "}
            {names[result.status]}
          </strong>
          {"　"}不一致 {seconds(result.failed_ticks)}　ID{" "}
          {result.run.slice(0, 8)}
        </p>
      )}
    </section>
  );
}
function exportReport(data: Suite) {
  const file = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2) + "\n"], {
      type: "application/json",
    }),
  );
  const a = document.createElement("a");
  a.href = file;
  a.download = "JBMD-suite-" + data.id.slice(0, 8) + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(file), 1000);
}
export function SuitePage({
  cases,
  report,
  locked,
  start,
  open,
}: {
  cases: { id: string; title: string }[];
  report?: Suite | null;
  locked: boolean;
  start: () => void;
  open: (run: string, other: string | null, tick?: number) => void;
}) {
  const rows = report?.rows ?? [];
  const working = report?.status === "running";
  const bad = rows.filter((r) => r.status === "failed");
  const passed = rows.filter((r) => r.status === "passed").length;
  const focus = bad[0];
  const ticks = Array.from({ length: 21 }, (_, i) => i);
  const done = report && !working;
  const header = !report
    ? "未実行"
    : working
      ? "試験中"
      : report.status === "incomplete"
        ? "中断"
        : "試験完了";
  return (
    <div className="qualification">
      <div className="qhead">
        <div>
          <h1>受信機の比較試験</h1>
          <p>
            同じ報告を「版管理あり」と「到着順」に送り、受信時の判断とその後の表示を1秒ごとに照合します。
          </p>
        </div>
        <span className="filler" />
        {done && (
          <button onClick={() => exportReport(report)}>集計を保存</button>
        )}
        <button className="primary" disabled={locked} onClick={start}>
          {working ? "実行中…" : report ? "7事例を再試験" : "7事例を実行"}
        </button>
      </div>
      <div className="dashboard matrix">
        <div className="qstats" role="status">
          <b>
            {header}　{rows.length} / {report?.total ?? cases.length}
          </b>
          <span className="ok">合格 {passed}</span>
          <span className={bad.length ? "fail" : ""}>不合格 {bad.length}</span>
          <span className="filler" />
          <div className="key">
            <span>一致</span>
            <span>判断の差</span>
            <span>表示の差のみ</span>
          </div>
        </div>
        <div className="qgrid labels">
          <span>シナリオ</span>
          <span>版管理あり</span>
          <span>到着順</span>
          <div className="ticks">
            {ticks.map((t) => (
              <span key={t}>{t % 5 === 0 ? t + "s" : ""}</span>
            ))}
          </div>
          <span>最初の不一致</span>
        </div>
        {cases.map((c) => {
          const row = rows.find((r) => r.case === c.id);
          const first = row?.failed_ticks[0];
          const statusButton = (side: "baseline" | "candidate") => {
            const run = row?.[side];
            const status =
              row?.[
                side === "baseline" ? "baseline_status" : "candidate_status"
              ];
            return (
              <button
                aria-label={
                  c.id +
                  (side === "baseline" ? " 版管理あり" : " 到着順") +
                  " の記録"
                }
                disabled={!run}
                className={"verdict " + (status ?? "")}
                onClick={() =>
                  run &&
                  row &&
                  open(
                    run,
                    side === "baseline" ? row.candidate : row.baseline,
                    first,
                  )
                }
              >
                {status ? names[status] : "待機"}
              </button>
            );
          };
          return (
            <div
              key={c.id}
              className="qgrid qcase"
              data-bad={row?.status === "failed"}
            >
              <div>
                <code>{c.id}</code>
                {c.title}
              </div>
              {statusButton("baseline")}
              {statusButton("candidate")}
              <div
                className="ticks"
                role="img"
                aria-label={
                  row?.changed
                    ? "判断の差 " +
                      seconds(row.decision_ticks) +
                      "、表示の差 " +
                      seconds(row.changed)
                    : "比較前"
                }
              >
                {ticks.map((t) => (
                  <i
                    key={t}
                    title={t + "秒"}
                    className={
                      !row?.changed
                        ? ""
                        : row.decision_ticks.includes(t)
                          ? "decision"
                          : row.changed.includes(t)
                            ? "different"
                            : "match"
                    }
                  />
                ))}
              </div>
              <span>
                {first !== undefined && row?.candidate ? (
                  <button
                    className="qjump"
                    onClick={() => open(row.candidate!, row.baseline, first)}
                  >
                    {first}秒へ →
                  </button>
                ) : row?.status === "incomplete" ? (
                  "未完了"
                ) : (
                  "—"
                )}
              </span>
            </div>
          );
        })}
        <div className="insight">
          {report?.status === "incomplete" ? (
            <span className="fail">
              {rows.find((r) => r.status === "incomplete")?.reason ||
                "試験を完了できませんでした。装置と記録を確認してください。"}
            </span>
          ) : focus ? (
            <>
              <strong>{focus.case}</strong>　判断の差は{" "}
              {seconds(focus.decision_ticks)}。表示の差は{" "}
              {focus.changed ? seconds(focus.changed) : "比較不可"}。
              {focus.case === "S01" &&
                focus.decision_ticks[0] === 18 &&
                "到着順で処理すると、遅れて届いた第2版が終了済みのT-07を復活させます。S06では終了前の巻き戻りも確認できます。"}
            </>
          ) : working ? (
            "基準と比較用の受信機を1組ずつ検査しています。"
          ) : done ? (
            "全事例の判定が一致しました。"
          ) : (
            "比較用の受信機は古い報告も採用します。S01とS06で誤りを検出できるか試してください。"
          )}
        </div>
      </div>
      <p className="qnote">
        1回の試験で最大14件の試行を保存します。結果のボタンから各記録を開けます。集計は次の比較試験またはサーバー終了まで保持します。
      </p>
      <VerifyZip />
    </div>
  );
}
