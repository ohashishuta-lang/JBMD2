# Third-party notices

The prebuilt local UI contains React 18.3.1, React DOM 18.3.1 and Scheduler 0.23.2. Their common notice follows. The generated bundle also ships with [its license comments](jbmd/static/ui.js.LEGAL.txt). The JS build tool and type dependencies are recorded separately in [package-lock.json](web/package-lock.json).

MIT License

Copyright (c) Facebook, Inc. and its affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Three.js

The 3D view includes [Three.js 0.180.0](https://github.com/mrdoob/three.js/tree/r180).

```text
The MIT License

Copyright © 2010-2025 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## Earcut

The Three.js 3D bundle includes [Earcut 3.0.1](https://github.com/mapbox/earcut/blob/v3.0.1/LICENSE) for polygon triangulation.

```text
ISC License

Copyright (c) 2024, Mapbox

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
```

## Python

The console uses the pinned packages in [requirements.txt](requirements.txt). Python packages are installed separately. No wheel files are included in the source tree. The command-line engine uses only Python's standard library.

These notices apply to the respective dependencies. Original JBMD2 code is distributed under the [MIT License](LICENSE). Map tiles, data and third-party software retain their respective terms.

## 地図データ

出典　国土地理院「白地図」「陰影起伏図」を加工。[国土地理院コンテンツ利用規約](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html)（公共データ利用規約 第1.0版）。 [地理院タイル一覧](https://maps.gsi.go.jp/development/ichiran.html) ／ [地理院タイルの利用について](https://maps.gsi.go.jp/help/use.html) ／ [タイルの仕様](https://maps.gsi.go.jp/development/siyou.html)

- 2026年12月28日に取得。XYZ のズームレベル6、x=53〜59、y=22〜28のうち、白地図49枚と陰影起伏図22枚を同梱。対象範囲は日本の陸域を中心とし、国外の地物は省略される。陰影起伏図のないタイルには陰影を描かない。
- [同梱地図](jbmd/static/japan.svg)は原画像を埋め込み、色を調整して重ねたもの。地名、緯経線、演習記号、更新順を示す破線はJBMDで追加。地名は概略位置。演習表示や判定は国土地理院の提供情報に含まれない。
- 通常起動時の取得処理はない。再取得する場合のみ、リポジトリ直下で Node.js 20以降を使い、`node scripts/bundle-map.mjs` を実行する。配信元が更新されると内容も変わる。配布時のSVGはSHA-256が `27f6c88a251406b1b3e05ef7a54f5f5f418b5f2b48750143a66b6f2e6ca769fb`。

## 地球の海岸線と日本周辺の地形

3D表示の背景は次のデータを加工したもの。演習の計算や判定には使用しない。海岸線の簡略化や標高の平均化により、小島・海岸・山頂などの形状に差がある。

- [land.json](jbmd/static/land.json) は [Natural Earth 1:50m Land](https://www.naturalearthdata.com/downloads/50m-physical-vectors/50m-land/) を使用。[パブリックドメイン](https://www.naturalearthdata.com/about/terms-of-use/)。全球の陸地の外周1,421本を簡略化し、経度・緯度順の座標で格納。湖などの内周は省略した。
- [relief.txt](jbmd/static/relief.txt) は [NOAA National Centers for Environmental Information, ETOPO 2022](https://doi.org/10.25921/fd45-gt74) の[60秒間隔の標高データ](https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.html)を使用。[CC0 1.0](https://www.ncei.noaa.gov/access/metadata/landing-page/bin/iso?id=gov.noaa.ngdc.mgg.dem%3Aetopo_2022)。東経120〜156度、北緯20〜48度を0.1度間隔の361列×281行に変換した。各頂点の周囲4点で負の標高を0に置き換えてから平均し、16m単位の整数に丸めた。北から南、各行は西から東の順に1点1バイトで並べ、Base64で符号化した。

### 背景の再生成

再生成時のみ [Natural Earth v5.1.2 のGeoJSON](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_land.geojson) と [NOAA ERDDAP の抽出範囲](https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.json?z%5B6598:3:8281%5D%5B7198:3:9361%5D) をそれぞれ下記の名前で保存し、リポジトリ直下から実行する。入力パスは保存先に合わせる。変換はNode.jsの標準機能のみで動作し、同梱の背景ファイルを上書きする。

```sh
node scripts/bundle-world.mjs /path/to/ne_50m_land.geojson
node scripts/bundle-relief.mjs /path/to/etopo-full.json
```

## 札幌市の都市モデル

© 札幌市。[国土交通省 Project PLATEAU](https://www.mlit.go.jp/plateau/open-data/) の3D都市モデル（札幌市・2020年度）を加工。[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.ja)。中央区の1メッシュで高さのある1,344棟を抽出し、屋根の外周と高さを簡略化した。出典と加工内容は[街区データの説明](docs/city-source.md)を参照。

## 任意取得の宇宙天気データ

NOAA Space Weather Prediction Center の [Planetary K-index](https://www.spaceweather.gov/products/planetary-k-index) を JBMD2 がグラフ表示用に加工。[配信元の利用条件](https://www.weather.gov/disclaimer) ／ [取得と表示の詳細](docs/feeds.md)。ZIPとソースには観測データを同梱していない。

日本語・英語 README のリプレイ画像は JBMD2 の架空演習画面。地図は国土地理院「白地図」「陰影起伏図」を加工しています。表示される機体は架空です。

The replay screenshots in both guides show a synthetic JBMD2 exercise on maps adapted from the Geospatial Information Authority of Japan’s blank and hillshade tiles.
