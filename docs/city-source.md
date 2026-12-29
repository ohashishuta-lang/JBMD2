# PLATEAU 街区表示の出典と再生成

## 札幌市中央区の街並み

© 札幌市。国土交通省 Project PLATEAU の「3D都市モデル（札幌市・2020年度）」を JBMD2 が加工した。[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja) を適用。加工後の表示について国土交通省・札幌市による確認や推奨を受けたものではない。

- [公式オープンデータ](https://www.mlit.go.jp/plateau/open-data/) ／ [利用条件に関する公式FAQ](https://www.mlit.go.jp/plateau/faq/) ／ [CityGML 配信サービス](https://docs.plateauview.mlit.go.jp/datasets/citygml/)
- [配信元の建築物ファイル](https://assets.cms.plateau.reearth.io/assets/be/3b8cfb-5459-4f9d-b08c-fb4ab72fbdbd/01100_sapporo-shi_city_2020_citygml_7_op/udx/bldg/64414268_bldg_6697_op.gml) は市区町村コード 01101 の街区を収録。2026年12月29日に PLATEAU 配信サービスから取得した。配信カタログの整備年度は2020年、登録年度は2024年、仕様は4.1。表示に使う年は整備年度を指す。
- 出力は [city.json](../jbmd/static/city.json)。背景の街並みをオフラインで眺めるための独立したデータで、演習の物理計算や判定には使用しない。

## 加工と制約

原典1メッシュの建物1,356棟から高さが欠測の12棟を除き、1,344棟を収録した。建物ごとに LOD0 の屋根外周線（`lod0RoofEdge`）を平面に投影し、原典の建物高さ（`measuredHeight`、2〜106 m）で立ち上げられる形にした。地表の標高差、屋根の傾き、窓、中庭などの内周部分を省略したため、建物の形状や見かけの高さには差がある。

出力は各建物の高さと輪郭を `[高さ, [東, 北, 東, 北, …]]` の順でメートル単位で記録する。建物名・住所・地物ID・緯経度は含めない。全輪郭の外接矩形の中心を原点に、半径6,371 kmの球を仮定して東西・南北の長さを概算した。平面上の座標は0.1 m単位に丸め、反時計回りに並べた。末尾で始点は繰り返さない。画面に収める範囲は東西約1.16 km、南北約0.95 km。現況確認や測量には適さない。

## 同梱データの再生成

配信元のファイルを手元に保存し、Python 3.11でリポジトリ直下から以下を実行する。通常の表示やテストでは再取得不要。再生成には外部ライブラリを使わない。

```sh
python3.11 -B scripts/bundle-city.py /path/to/64414268_bldg_6697_op.gml --output /tmp/jbmd-city.json
cmp /tmp/jbmd-city.json jbmd/static/city.json
python3.11 -B -m unittest discover -s tests -p 'test_city.py'
```

`--output` を省略すると同梱ファイルを更新する。入力は gzip 展開後の XML で、SHA-256 が `b54facbf9d8fed54700b37db105c363c1c997604a8a870b58a6f3bef2ded15e9` のときだけ読み込む。配信元の更新による差異を検出したら、データの整備年度、対象範囲、ライセンスと加工方法を再確認する。
