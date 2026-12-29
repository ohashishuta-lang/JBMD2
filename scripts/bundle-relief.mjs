// Build only: node scripts/bundle-relief.mjs /path/to/etopo-full.json
// Source: NOAA NCEI, ETOPO 2022, 60 arc-second surface, EGM2008, CC0-1.0.
// https://doi.org/10.25921/fd45-gt74
// ERDDAP subset (every third cell, four surrounding samples per vertex):
// https://oceanwatch.pifsc.noaa.gov/erddap/griddap/ETOPO_2022_v1_60s.json?z%5B6598:3:8281%5D%5B7198:3:9361%5D
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const { table } = JSON.parse(readFileSync(process.argv[2]));
assert.deepEqual(table.columnNames, ["latitude", "longitude", "z"]);
assert.deepEqual(table.columnUnits, ["degrees_north", "degrees_east", "meters"]);
const width = 361, height = 281;
assert.equal(table.rows.length, 4 * width * height);
const grid = Buffer.alloc(width * height);
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        // Source goes south to north. The display texture goes north to south.
        const index = ((height - y - 1) * 2 + dy) * 2 * width + 2 * x + dx;
        const [lat, lon, z] = table.rows[index];
        assert(Math.abs(lat - (48 - y / 10 + (dy - .5) / 20)) < 1e-6);
        assert(Math.abs(lon - (120 + x / 10 + (dx - .5) / 20)) < 1e-6);
        assert(Number.isFinite(z) && z >= -12000 && z <= 9000);
        sum += Math.max(0, z);
      }
    }
    // Coarse display only. Each byte represents 16 m after averaging.
    grid[y * width + x] = Math.min(255, Math.round(sum / 4 / 16));
  }
}
assert(grid.some(z => z > 100) && grid.includes(0));
writeFileSync(new URL("../jbmd/static/relief.txt", import.meta.url), grid.toString("base64"));
console.log(`${width} × ${height}, ${grid.length} samples`);
