// Package GSI XYZ tiles in one offline SVG without resampling the source PNGs.
// See THIRD_PARTY.md. Run from the repo root with Node 20+.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

const [source] = process.argv.slice(2);
const layers = { hillshademap: [], blank: [] };
const base = "https://cyberjapandata.gsi.go.jp/xyz";
const signature = Buffer.from("89504e470d0a1a0a", "hex");
for (let x = 53; x <= 59; x++) {
  for (let y = 22; y <= 28; y++) {
    for (const layer of Object.keys(layers)) {
      const url = `${base}/${layer}/6/${x}/${y}.png`;
      const file = `${layer[0]}-${x}-${y}.png`;
      let bytes;
      if (source) {
        bytes = await readFile(join(source, file));
        if (
          layer === "hillshademap" &&
          bytes.toString("utf8", 0, 200).includes("NoSuchKey")
        )
          continue;
      } else {
        const response = await fetch(url);
        if (layer === "hillshademap" && response.status === 404) continue;
        if (!response.ok) throw Error(url + " " + response.status);
        bytes = Buffer.from(await response.arrayBuffer());
      }
      if (
        !bytes.subarray(0, 8).equals(signature) ||
        bytes.readUInt32BE(16) !== 256 ||
        bytes.readUInt32BE(20) !== 256
      )
        throw Error("Invalid tile " + file);
      layers[layer].push(
        `<image x="${256 * (x - 53)}" y="${256 * (y - 22)}" width="256" height="256" href="data:image/png;base64,${bytes.toString("base64")}"/>`,
      );
    }
  }
}
if (!layers.hillshademap.length) throw Error("Missing relief");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1792 1792" width="1792" height="1792" color-interpolation-filters="sRGB">
<title>出典 国土地理院「白地図」「陰影起伏図」を加工 https://maps.gsi.go.jp/development/ichiran.html</title>
<defs>
<filter id="land" x="0" y="0" width="100%" height="100%">
  <feColorMatrix values=".55 0 0 0 -.10  .65 0 0 0 -.045  .68 0 0 0 -.01  0 0 0 1 0"/>
</filter>
<filter id="lines" x="0" y="0" width="100%" height="100%">
  <feColorMatrix values="0 0 0 0 .69  0 0 0 0 .86  0 0 0 0 .91  -1.35 0 0 0 1.35"/>
</filter>
</defs>
<g filter="url(#land)">
${layers.hillshademap.join("\n")}
</g>
<g filter="url(#lines)">
${layers.blank.join("\n")}
</g>
</svg>
`;
console.log(
  layers.hillshademap.length,
  layers.blank.length,
  createHash("sha256").update(svg).digest("hex"),
);
await writeFile("jbmd/static/japan.svg", svg);
