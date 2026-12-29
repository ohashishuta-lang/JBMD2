// Localize only known server-generated text at the display boundary. Names,
// protocol values, archive checksums and the stored audit trail stay unchanged.
const messages = new Map<string, string>([
  ["入力内容を確認してください", "Check your input."],
  ["試行ID・連番の不一致", "Run ID or sequence number mismatch."],
  [
    "4 MiB以下の試行ZIPを選んでください。",
    "Choose a run ZIP no larger than 4 MiB.",
  ],
  ["試行ZIPを確認できません。", "Could not verify the run ZIP."],
  ["通常配信", "Normal delivery"],
  ["旧版の遅着", "Late revision"],
  ["同版の重複", "Duplicate revision"],
  ["更新の欠落", "Missing update"],
  ["保留からの復帰", "Batch release"],
  ["同時到着", "Simultaneous arrival"],
  ["終了前の順序逆転", "Out of order before closure"],
  [
    "全9通が発行の1秒後に到着します。T-07は13秒に区画Bへ移り、15秒に表示を終了します。",
    "All nine reports arrive one second after issue. T-07 moves to zone B at 13 s and closes at 15 s.",
  ],
  [
    "T-07の第2版だけが18秒に遅れて到着します。15秒に終了した航跡が復活しないことを確認します。",
    "T-07 closes at 15 s. Revision 2 arrives late at 18 s. Check that the closed track stays off the map.",
  ],
  [
    "T-07の第2版が13秒と14秒に届きます。2通目は重複として記録し、状態は変えません。",
    "Revision 2 of T-07 arrives at 13 s and again at 14 s. Log the duplicate without changing the track.",
  ],
  [
    "T-07の第2版が届きません。区画Aの表示を保ち、15秒に第3版を受けて終了します。",
    "Revision 2 of T-07 never arrives. Keep the track in zone A until revision 3 closes it at 15 s.",
  ],
  [
    "T-07の3通を16秒に一括配信します。1刻みで順に処理し、その秒の終わりには終了となります。",
    "All three reports for T-07 arrive at 16 s. Process them in order within the same tick. The track should close by the end of that tick.",
  ],
  [
    "15秒にT-07の第2版が2通、第3版が1通届きます。送信連番、配信試行番号の順に処理します。",
    "At 15 s, two copies of revision 2 and one of revision 3 arrive for T-07. Sort by send sequence, then delivery attempt.",
  ],
  [
    "T-07の第2版が13秒に届き、第1版が14秒に遅れて届きます。15秒の終了まで区画Bを保てるか確認します。",
    "Revision 2 of T-07 arrives at 13 s, followed by revision 1 at 14 s. Does the track stay in zone B until it closes at 15 s?",
  ],
  [
    "NOAA の地磁気データを取得できませんでした。",
    "Could not retrieve geomagnetic data from NOAA.",
  ],
  ["別の試行または検査が進行中です", "Another run or check is in progress."],
  ["試行を起動できませんでした", "Could not start the run."],
  ["一括検査を起動できませんでした", "Could not start the test suite."],
  [
    "サーバー終了により一括検査を中断しました",
    "The server shut down during the test suite.",
  ],
  ["この試行は動作中ではありません", "This run is no longer active."],
  [
    "ローカル画面から操作してください",
    "Use the local console for this action.",
  ],
  [
    "application/zip の試行記録を指定してください",
    "Select a ZIP archive of a run.",
  ],
  ["ZIPファイルは4 MiBを超えています", "The ZIP file exceeds 4 MiB."],
  ["試行の仕様版に対応していません", "Unsupported run format."],
  ["比較条件が不明です", "Unknown comparison settings."],
  ["未完了の試行", "Incomplete run"],
  ["受信機の相違", "Different receivers"],
  ["遅延比較はS00とS01のみ", "Delay comparison requires S00 and S01"],
  ["事例の相違", "Different cases"],
  ["入力条件が標準事例と異なる", "Inputs differ from the standard case"],
  ["外部装置の版を確認できません", "External device version unavailable"],
  ["実行方式の相違", "Different execution modes"],
  ["1秒送りは一時停止中のみ可能です", "Pause before stepping forward."],
  ["不明な時計操作です", "Unknown clock command."],
  ["手動停止", "Stopped by user"],
  [
    "再計算には現在版と同一の内蔵事例・装置・完了記録が必要です",
    "Recomputation requires a finished run with the same built-in case and engine.",
  ],
  [
    "合格した試行の論理イベント列が基準と異なります。",
    "The run passed but its event sequence differs from the baseline.",
  ],
  [
    "試行のZIPファイルは4 MiB以下にしてください",
    "Select a run archive of at most 4 MiB.",
  ],
  ["ZIPの形式が不正です", "Invalid ZIP file."],
  [
    "JBMDの試行を保存した3ファイルのZIPを指定してください",
    "Choose a JBMD ZIP archive containing all three run files.",
  ],
  [
    "ZIPのファイル名または件数が不正です",
    "Unexpected file names or number of files in the ZIP.",
  ],
  [
    "ZIPを読み込めません。破損または未対応の形式です",
    "The ZIP is damaged or in an unsupported format.",
  ],
  ["試行IDが不正です", "Invalid run ID."],
  ["終了刻みが不正です", "Invalid final tick."],
  ["事例IDとシナリオが必要です", "Case ID and scenario required."],
  ["記録とシナリオの条件が異なります", "The run does not match the scenario."],
  ["実行条件が不正です", "Invalid run settings."],
  [
    "試行の仕様版または環境情報が不正です",
    "Invalid run format or environment metadata.",
  ],
  [
    "エンジンまたは入力の識別値が不一致です",
    "Engine or input checksum mismatch.",
  ],
  ["試行の状態または理由が不正です", "Invalid run status or reason."],
  [
    "試行の刻み数が終了条件と一致しません",
    "Tick count does not match the end condition.",
  ],
  [
    "不一致のない試行は不合格にできません",
    "A run with no mismatches cannot fail.",
  ],
  [
    "合格と不合格理由が矛盾しています",
    "A passing run cannot have a failure reason.",
  ],
  ["試行の設定が破損しています", "Corrupt run settings."],
  ["記録の試行IDが一致しません", "Run IDs do not match."],
  ["終了した試行には追記できません", "Cannot append to a finished run."],
  [
    "記録件数と進捗が一致しません",
    "Run progress does not match the record count.",
  ],
  ["試行の状態を変更できません", "Cannot update run status."],
  ["manifest.json の終端が不正です", "Invalid end of manifest.json."],
  ["manifest.json の項目が不正です", "Invalid fields in manifest.json."],
  [
    "manifest.json の識別値または形式が一致しません",
    "Invalid manifest.json format or checksum.",
  ],
  ["events.jsonl の件数が一致しません", "Row count mismatch in events.jsonl."],
  ["events.jsonl の識別値が一致しません", "Checksum mismatch in events.jsonl."],
  [
    "verification.csv の識別値または検査結果が一致しません",
    "Checksum or test result mismatch in verification.csv.",
  ],
  ["JSONのキーが重複しています。", "Duplicate JSON key."],
  ["定義の項目に過不足があります。", "Missing or unexpected fields."],
  ["仕様版が異なります。", "Unexpected format version."],
  ["未対応の事例IDです。", "Unsupported case ID."],
  ["報告一覧が必要です。", "A list of reports is required."],
  ["JSONが壊れています", "Invalid JSON."],
  ["オブジェクトが必要です", "Expected an object."],
  ["ZIPの格納形式が不正です", "Invalid ZIP storage format."],
  ["展開サイズが上限を超えています", "Decompressed size exceeds the limit."],
  ["展開サイズが一致しません", "Decompressed size mismatch."],
  ["受信状態がありません", "Missing receiver state."],
  ["配信件数と判定数が異なります", "Delivery and decision counts differ."],
  ["記録の項目が不正です", "Invalid record fields."],
  ["判定が不正です", "Invalid decision."],
  ["発行情報が不正です", "Invalid source report."],
  ["状態の形式が不正です", "Invalid state format."],
  ["航跡の形式が不正です", "Invalid track format."],
  [
    "期待値との照合結果が不一致です",
    "Verification result does not match the expected state.",
  ],
  ["不一致を含む試行は合格にできません", "A run with mismatches cannot pass."],
]);

export function englishServerText(s: string): string {
  if (!s || !/[\u3040-\u30ff\u3400-\u9fff]/.test(s)) return s;
  const known = messages.get(s);
  if (known) return known;
  if (s.startsWith("基準試行が合格しませんでした。"))
    return (
      "Baseline failed. " +
      englishServerText(s.slice("基準試行が合格しませんでした。".length))
    );
  if (s.startsWith("比較不可 "))
    return (
      "Cannot compare. " +
      s.slice(5).split("、").map(englishServerText).join(", ")
    );
  const match =
    /^(Error|manifest\.json|verification\.csv|events\.jsonl|刻み \d+|記録のシナリオが不正です|試行がありません): (.+)$/.exec(
      s,
    );
  if (match) {
    const prefix = match[1]
      .replace(/^刻み /, "Tick ")
      .replace("記録のシナリオが不正です", "Invalid scenario")
      .replace("試行がありません", "Run not found");
    return prefix + ": " + englishServerText(match[2]);
  }
  return s
    .replace(
      /^(\d+)秒 (\S+) の状態 期待 (.*) ／ 実際 (.*)$/,
      "$1 s · $2 state. Expected $3, got $4",
    )
    .replace(
      /^(\d+)秒 判定 期待 (.*) ／ 実際 (.*)$/,
      "$1 s · Decisions. Expected $2, got $3",
    )
    .replace(
      /^(\d+)秒 受信状態が欠落または不正です。$/,
      "$1 s · Missing or invalid receiver state.",
    )
    .replace(
      /^試行IDまたは刻みが不一致です \(期待値 (\d+)\)$/,
      "Run ID or tick mismatch (expected $1).",
    )
    .replace(
      /^events.jsonl の刻み (\d+) の識別値が一致しません$/,
      "Checksum mismatch in events.jsonl at tick $1.",
    )
    .replace(
      /^刻み (\d+) の記録が欠落または破損しています$/,
      "Missing or corrupt record for tick $1.",
    )
    .replace(/^連接仕様に合いません /, "Protocol mismatch ")
    .replace(/^(\w+) が不正です$/, "Invalid $1.")
    .replace(
      /^(\w+) の形式または試行IDが不正です$/,
      "Invalid format or run ID in $1.",
    );
}
