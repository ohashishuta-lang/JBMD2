import { serverText, tr } from "./i18n.ts";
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
  get passed() {
    return tr("合格", "Pass");
  },
  get failed() {
    return tr("不合格", "Fail");
  },
  get running() {
    return tr("記録中", "Recording");
  },
  get incomplete() {
    return tr("未完了", "Incomplete");
  },
  get skipped() {
    return tr("未実施", "Skipped");
  },
};
const seconds = (ticks: number[]) =>
  ticks.length
    ? ticks.join(tr("・", " · ")) + tr(" 秒", " s")
    : tr("なし", "None");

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
          <b>{tr("保存した試行を検証", "Verify a saved run")}</b>
          <small>
            {tr(
              "「記録を保存」で取得したZIPをこの端末で照合します。履歴には追加しません。",
              "Check a ZIP from “Save record” on this device. This will not add it to your history.",
            )}
          </small>
        </div>
        <span className="filler" />
        <input
          type="file"
          hidden
          accept=".zip,application/zip"
          aria-label={tr("検証するZIP", "Run ZIP to verify")}
          ref={filePicker}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void verify(file);
          }}
        />
        <button disabled={busy} onClick={() => filePicker.current?.click()}>
          {busy ? tr("検証中…", "Verifying…") : tr("ZIPを選択", "Choose ZIP")}
        </button>
      </div>
      {error && (
        <p role="alert">
          <span className="fail">
            {tr("検証できません", "Verification failed")}　{serverText(error)}
          </span>
        </p>
      )}
      {result && (
        <p role="status">
          <strong className="ok">
            {tr("記録の整合性を確認", "Record verified")}
          </strong>
          {"　"}
          {result.case} / {result.receiver}　v{result.version}　{result.frames}
          {tr("刻み　試行結果", " ticks · Result")}
          <strong className={result.status === "failed" ? "fail" : ""}>
            {" "}
            {names[result.status]}
          </strong>
          {"　"}
          {tr("不一致", "Mismatch")} {seconds(result.failed_ticks)}　ID{" "}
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
    ? tr("未実行", "Not run")
    : working
      ? tr("試験中", "Testing")
      : report.status === "incomplete"
        ? tr("中断", "Stopped")
        : tr("試験完了", "Complete");
  return (
    <div className="qualification">
      <div className="qhead">
        <div>
          <h1>{tr("受信機の比較試験", "Receiver test suite")}</h1>
          <p>
            {tr(
              "同じ報告を「版管理あり」と「到着順」に送り、受信時の判断とその後の表示を1秒ごとに照合します。",
              "Send identical reports to both receivers. Compare their decisions and displays second by second.",
            )}
          </p>
        </div>
        <span className="filler" />
        {done && (
          <button onClick={() => exportReport(report)}>
            {tr("集計を保存", "Save summary")}
          </button>
        )}
        <button className="primary" disabled={locked} onClick={start}>
          {working
            ? tr("実行中…", "Running…")
            : report
              ? tr("7事例を再試験", "Rerun 7 cases")
              : tr("7事例を実行", "Run 7 cases")}
        </button>
      </div>
      <div className="dashboard matrix">
        <div className="qstats" role="status">
          <b>
            {header}　{rows.length} / {report?.total ?? cases.length}
          </b>
          <span className="ok">
            {tr("合格", "Pass")} {passed}
          </span>
          <span className={bad.length ? "fail" : ""}>
            {tr("不合格", "Fail")} {bad.length}
          </span>
          <span className="filler" />
          <div className="key">
            <span>{tr("一致", "Match")}</span>
            <span>{tr("判断の差", "Decision differs")}</span>
            <span>{tr("表示の差のみ", "Display only")}</span>
          </div>
        </div>
        <div className="qgrid labels">
          <span>{tr("シナリオ", "Scenario")}</span>
          <span>{tr("版管理あり", "Versioned")}</span>
          <span>{tr("到着順", "Arrival order")}</span>
          <div className="ticks">
            {ticks.map((t) => (
              <span key={t}>{t % 5 === 0 ? t + "s" : ""}</span>
            ))}
          </div>
          <span>{tr("最初の不一致", "First mismatch")}</span>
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
                  (side === "baseline"
                    ? tr(" 版管理あり", " Versioned")
                    : tr(" 到着順", " Arrival order")) +
                  tr(" の記録", " run")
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
                {status ? names[status] : tr("待機", "Ready")}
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
                {serverText(c.title)}
              </div>
              {statusButton("baseline")}
              {statusButton("candidate")}
              <div
                className="ticks"
                role="img"
                aria-label={
                  row?.changed
                    ? tr("判断の差 ", "Decision differs at ") +
                      seconds(row.decision_ticks) +
                      tr("、表示の差 ", ", display differs at ") +
                      seconds(row.changed)
                    : tr("比較前", "Awaiting comparison")
                }
              >
                {ticks.map((t) => (
                  <i
                    key={t}
                    title={t + tr("秒", "s")}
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
                    {first}
                    {tr("秒へ →", "s →")}
                  </button>
                ) : row?.status === "incomplete" ? (
                  tr("未完了", "Incomplete")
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
              {serverText(
                rows.find((r) => r.status === "incomplete")?.reason ?? "",
              ) ||
                tr(
                  "試験を完了できませんでした。装置と記録を確認してください。",
                  "Could not finish the tests. Check the devices and logs.",
                )}
            </span>
          ) : focus ? (
            <>
              <strong>{focus.case}</strong>　
              {tr("判断の差は", "Decision differences ·")}{" "}
              {seconds(focus.decision_ticks)}
              {tr("。表示の差は", ". Display differences ·")}{" "}
              {focus.changed
                ? seconds(focus.changed)
                : tr("比較不可", "Unavailable")}
              {tr("。", ". ")}
              {focus.case === "S01" &&
                focus.decision_ticks[0] === 18 &&
                tr(
                  "到着順で処理すると、遅れて届いた第2版が終了済みのT-07を復活させます。S06では終了前の巻き戻りも確認できます。",
                  "The arrival-order receiver restored T-07 after it ended because revision 2 arrived late. See S06 for a rollback before a track ends.",
                )}
            </>
          ) : working ? (
            tr(
              "基準と比較用の受信機を1組ずつ検査しています。",
              "Testing each case with both receivers.",
            )
          ) : done ? (
            tr(
              "全事例の判定が一致しました。",
              "The receivers agreed in every case.",
            )
          ) : (
            tr(
              "比較用の受信機は古い報告も採用します。S01とS06で誤りを検出できるか試してください。",
              "The arrival-order receiver accepts outdated reports. Run the suite to spot the errors in S01 and S06.",
            )
          )}
        </div>
      </div>
      <p className="qnote">
        {tr(
          "1回の試験で最大14件の試行を保存します。結果のボタンから各記録を開けます。集計は次の比較試験またはサーバー終了まで保持します。",
          "Each suite saves up to 14 runs. Select a result to open its record. The summary stays available until the next suite starts or the server stops.",
        )}
      </p>
      <VerifyZip />
    </div>
  );
}
