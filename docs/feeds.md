# NOAA の宇宙天気データ

地球全体の地磁気の乱れを示す Kp 指数を、3時間ごとの推定値で表示する。演習の進行や再生時刻とは独立した参考情報で、特定の場所や回線の状態を示すものではない。飛行計算、採点、通信条件、閲覧席の配信には使わない。

## データと更新

- 出典は米国 NOAA Space Weather Prediction Center の [Planetary K-index](https://www.spaceweather.gov/products/planetary-k-index)。[公式の公開 JSON](https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json) から観測区間の時刻と Kp を抽出し、JBMD2 が表示用に加工している。最新区間を含む72時間分、最大24点を時刻順に表示する。欠測値は補間せずに省く。
- APIキー、ユーザー登録、課金は不要。[NOAA/NWS の利用条件](https://www.weather.gov/disclaimer)に従い出典を示す。JBMD2 の表示は独自のものであり、NOAA による公式発表や推奨を意味しない。配信の即時性は保証されていない。
- 自動取得は行わない。統制席で明示的に取得した時だけ、サーバーが固定の HTTPS 宛先に問い合わせる。接続元IPアドレスは配信元から見える。演習の情報、閲覧コード、ユーザーの位置情報や認証情報は送信しない。
- 成功後は5分間、同じ統制サーバーのメモリ上の値を再利用する。未取得なら空欄で、起動時の外部通信はない。接続できないときや応答が不正なときは直前の成功データと取得日時を保ち、失敗を表示する。次の手動取得まで60秒待つ。サーバー終了時にキャッシュは消える。
- 観測時刻は3時間区間の開始時刻で、取得時刻はサーバーが応答を受け取った時刻。最新の観測時刻が6時間以上前のときや取得に失敗したときに古い値として扱う。6時間は JBMD2 の表示上の区切り。

## ローカル API と試験

統制席の `GET /api/space` はキャッシュだけを参照する。`POST /api/space` は同じオリジンから `X-JBMD: 1` と `Content-Type: application/json` を付け、空のオブジェクト `{}` を送った場合に更新を要求できる。宛先を変更する入力はない。別ポートの閲覧席には両方とも提供しない。

応答には `status`（未取得 `empty`、取得済み `ok`、取得失敗 `error`）、`points`（時刻 `time` と値 `kp` の列）、`observedAt`、`fetchedAt`、`stale`、`retryAfter`（秒）、`error` を含む。日時は UTC。外部データ取得失敗時もローカルの応答は HTTP 200 となるため、`status` と日時を確認する。

リポジトリ直下で `.venv/bin/python -B -m unittest discover -s tests -p test_feeds.py -v` を実行すると、外部通信を行わずに応答検査、キャッシュと復帰、ローカル API を確認できる。
