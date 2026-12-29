# コマンドライン操作

リポジトリ直下で Python 3.11 を使う。画面を使わない実行と照合には標準ライブラリだけで足りる。表示画面を起動する `serve` は別途依存パッケージが必要。

## まず試す

```sh
python3.11 -m jbmd run S01 --export results
python3.11 -m jbmd list
```

1行目は[旧版が遅れて届く事例](scenarios.md)を別プロセスの模擬装置AとBで実行する。保存先のSQLiteと `results/試行ID/` の両方に記録が残る。正常なら `status` は `passed`、`frames` は21、`failed_ticks` は空。2行目で新しい順に試行ID（`run`）、状態、開始時刻などを確認できる。

既定のDBは `~/.jbmd/runs.sqlite3`。別の保存先を使う場合は、すべてのコマンドでサブコマンドの前に `--db` を指定する。

```sh
python3.11 -m jbmd --db ./trial.sqlite3 run S01
python3.11 -m jbmd --db ./trial.sqlite3 serve --port 8712 --open
```

同じDBを指定した画面からCLIの履歴も参照できる。起動先はローカルの `127.0.0.1`。ブラウザを開かない場合は `--open` を省略する。

## 受信機を7事例で試験する

```sh
python3.11 -m jbmd suite
python3.11 -m jbmd suite --mode memory
python3.11 -m jbmd suite --receiver-cmd python3.11 -B -m jbmd.wire B strict
```

1行目は装置A・Bを別プロセスで動かす。S00からS06まで、各事例を基準受信機と比較用受信機で1回ずつ実行する。2行目は同じ内容をプロセス内で実行する。どちらも基準 `strict` は7件合格、比較用 `last` は5件合格・2件不合格になり、全体の `status` は `failed`、終了値は1となる。各コマンドで最大14試行がSQLiteに追加される。

| 事例 | `decision_ticks` | `changed` | `failed_ticks` |
|---|---|---|---|
| S01 | `[18]` | `[18, 19, 20]` | `[18, 19, 20]` |
| S06 | `[14]` | `[14]` | `[14]` |
| ほかの5事例 | `[]` | `[]` | `[]` |

`rows` の各行で、`baseline` と `candidate` は両試行のID。比較対象の判定が期待値と異なる秒が `decision_ticks`、基準受信機と表示状態が異なる秒が `changed`、期待値に対して判定または状態が異なる秒が `failed_ticks`。S01では一度の誤った採用が後続の2秒にも影響する。S06では15秒に終了報告が届くため、14秒の差だけが残る。

3行目は同梱の通常受信機を外部コマンドとして指定する動作例。期待値による採点は全件合格し、終了値は0になる。外部プログラムの版を確認できないため、基準との条件比較は `comparison: skipped`、`changed` は `null`。外部装置の指定はCLIだけで受け付ける。

基準の不合格、装置の停止、記録の失敗、内蔵受信機同士の比較不能があると `incomplete` で試験を打ち切る。実施済みの行と `reason` を確認する。基準が成立しない場合は、その事例の比較対象を実行しない。

## 差分を再現する

```sh
python3.11 -m jbmd run S00
python3.11 -m jbmd run S01
python3.11 -m jbmd run S01 --receiver last
```

3行目は意図的に古い版を再採用する比較用受信機を選ぶ。終了値1、`status` は `failed`、`failed_ticks` は `[18, 19, 20]` が想定結果。以下では RUN_A、RUN_B、RUN_C をそれぞれ上の1〜3行目で表示した試行IDに置き換える。

```sh
python3.11 -m jbmd compare RUN_A RUN_B --change delay
python3.11 -m jbmd compare RUN_B RUN_C --change receiver
python3.11 -m jbmd replay RUN_B --tick 18
python3.11 -m jbmd replay RUN_C --tick 18
python3.11 -m jbmd recompute RUN_B
```

- `compare` の `changed` は受信状態に差がある時刻で、1行目は13・14秒、2行目は18〜20秒。`same` は試行IDを除いた論理イベント列全体が同じかを示す。比較できない場合は `comparable` が偽になり、`reasons` に理由が出る。既定の `--change none` では事例も受信機も同一でなければならない。
- `replay` は元の記録を読む。18秒のT-07は正常例で第3版の終了状態、誤実装例で第2版の区画B。時刻を省略すると全記録を表示する。
- `recompute` は内蔵装置を使った新しい試行を保存し、元の試行と比較する。同じ誤りを再現すれば、その試行が不合格でも `same` は真になる。

比較試験のS06を詳しく見るには、`BASE` と `CANDIDATE` をその行の試行IDに置き換える。14秒の `delivered` はどちらも第1版だが、`decisions` は基準で `stale`、比較用で `apply` になる。

```sh
python3.11 -m jbmd replay BASE --tick 14
python3.11 -m jbmd replay CANDIDATE --tick 14
python3.11 -m jbmd compare BASE CANDIDATE --change receiver
```

## 記録を渡す

```sh
python3.11 -m jbmd export RUN_B results
python3.11 -m jbmd verify results/RUN_B
python3.11 -m jbmd verify ~/Downloads/JBMD-RUN_B.zip
```

`export` は指定先に試行IDのディレクトリを新規作成し、同じ名前があれば上書きせず終了する。2行目はそのフォルダーを照合する。3行目はブラウザの **記録を保存** でダウンロードした試行ZIPを直接照合する例。ファイル名は手元のものに置き換える。画面の **比較試験 → ZIPを選択** でも試行ZIPを検査できる。**集計を保存** で得るJSONは比較結果の一覧で、この検査には使えない。

試行ZIPは4 MiB以下。直下に `manifest.json`（256 KiB以下）、`events.jsonl`（2 MiB以下）、`verification.csv`（1 MiB以下）の3ファイルだけを含む。無圧縮またはDeflate形式に対応し、暗号化、コメント付きZIP、リンク、重複名は受け付けない。

検証中に装置を起動したり、ZIPをディスクに展開したり、記録を履歴に追加したりしない。`integrity: ok` は記録間の整合を示す。試行の合否は `status` を別に確認する。不合格の試行でも、記録が整合していれば検証の終了値は0。保存物の作成者や現実の装備性能を証明する機能はない。

## その他の指定

| 引数 | 意味 |
|---|---|
| `run S00` 〜 `run S06` | [合成7事例](scenarios.md)から1つを選ぶ。 |
| `--mode process` | 既定。模擬装置AとBを独立プロセスとして動かす。 |
| `--mode memory` | プロセス内で計算する。記録はSQLiteに保存される。 |
| `run ... --receiver strict` | 単独実行の既定。古い版を棄却する。 |
| `run ... --receiver last` | 比較用。到着順に上書きする。 |
| `--receiver-cmd PROGRAM ...` | 利用者が指定した信頼済みの受信機を起動する。プロセス実行に限る。必ず最後に置き、`--receiver` と併用しない。[仕様と例](protocol.md)を参照。 |

外部受信機は端末の利用者と同じ権限で起動する。CLIは指定された引数を配列で渡し、シェル解釈を行わない。記録する受信機名は `external`。起動コマンドは記録せず、保存済みの外部受信機試行は自動再計算・条件比較の対象から外す。

## 終了値

`serve` とヘルプ等を除き、結果は標準出力へJSONで出る。操作エラーは標準エラー出力で確認する。

| 値 | 意味 |
|---:|---|
| 0 | 操作成功。差がある比較、検査不合格の記録の正常な読み出しも含む。 |
| 1 | 実行した事例の不合格・未完了、比較不可、再計算の不一致、読込や保存の失敗等。 |
| 2 | 引数不正。各サブコマンドの `--help` を参照。 |
| 130 | CLI処理をキーボードで中断。 |
