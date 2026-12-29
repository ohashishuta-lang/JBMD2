// Build one portable document. Relative URLs, a server and npm are unnecessary
// for a visitor, including when opening the file directly from a desktop.
import { build } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const here = fileURLToPath(new URL(".", import.meta.url));
const file = (name) => new URL(name, import.meta.url);
const read = (name) => readFile(file(name), "utf8");
const map = await read("../jbmd/static/japan.svg");
if (
  createHash("sha256").update(map).digest("hex") !==
  "27f6c88a251406b1b3e05ef7a54f5f5f418b5f2b48750143a66b6f2e6ca769fb"
)
  throw Error("Review the map and update its provenance before distributing.");
const credits = [
  await read("../LICENSE"),
  (await read("../THIRD_PARTY.md")).split("## Three.js")[0].trim(),
].join("\n\n");
const { outputFiles } = await build({
  absWorkingDir: here,
  entryPoints: ["demo.tsx"],
  bundle: true,
  minify: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  write: false,
  legalComments: "inline",
  define: {
    __NOTICES__: JSON.stringify(credits),
    __BASEMAP__: JSON.stringify(
      "data:image/svg+xml;base64," + Buffer.from(map).toString("base64"),
    ),
  },
});
const js = outputFiles[0].text;
const styles = await read("./demo.css");
if (/<\/script/i.test(js) || /<\/style/i.test(styles))
  throw Error("Unsafe inline markup");
const cspHash = createHash("sha256").update(js).digest("base64");
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#090f17">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${cspHash}'; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>JBMD2 · One aircraft, three screens</title>
<meta name="description" content="Pass an aircraft report between three desks. Try both choices, rewind the same second and see what each person knew. A free, bilingual JBMD2 demo.">
<meta property="og:title" content="JBMD2 · One aircraft, three screens">
<meta property="og:description" content="Send now or wait for an update? Try two short, fictional air defense exercises in your browser. English and Japanese.">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Cpath fill='%234bf5d4' d='M14 1 27 24H21L14 11 7 24H1ZM14 16 19 25H9Z'/%3E%3C/svg%3E">
<style>${styles}</style>
</head>
<body>
<div id="root"><noscript>Enable JavaScript to run the demo. 体験版の実行にはJavaScriptが必要です。 <a href="https://github.com/ohashishuta-lang/JBMD2">JBMD2 on GitHub</a></noscript></div>
<script>${js}</script>
</body></html>
`;
await mkdir(file("../dist/"), { recursive: true });
await writeFile(file("../dist/index.html"), html);
await writeFile(file("../dist/.nojekyll"), "");
console.log("dist/index.html", Buffer.byteLength(html), "bytes");
