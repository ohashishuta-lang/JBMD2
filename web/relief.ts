import * as T from "three";
import { cities, latY, lonX } from "./japan";
import { readBasemap } from "./terrain";

// The map is an illustration beneath the exercise. Only cartographic layers
// use this projection. Motion and messages remain in their own display units.
const centerX = lonX(136.5),
  centerY = latY(35.3),
  scale = 2.12 / (lonX(1) - lonX(0)),
  size = 3072,
  seaLevel = -1.5;
const px = (lon: number) => lonX(lon) - centerX + size / 2;
const py = (lat: number) => latY(lat) - centerY + size / 2;

export const places = [
  ...cities
    .filter((c) => !c[5])
    .map(([name, lon, lat, dir]) => ({
      name,
      lon,
      lat,
      dir,
    })),
  { name: "日本海", lon: 134, lat: 39.4, dir: 0 },
  { name: "太平洋", lon: 144, lat: 31, dir: 0 },
].map(({ name, lon, lat, dir }) => ({
  name,
  dir,
  pos: new T.Vector3(
    (lonX(lon) - centerX) * scale,
    seaLevel + 0.1,
    (latY(lat) - centerY) * scale,
  ),
}));

// Composite at the native GSI tile resolution. Draw neighbouring coastlines
// first so the higher detail Japanese tiles remain on top.
function chart(rings: number[][][], pic: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const ocean = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size * 0.55,
  );
  ocean.addColorStop(0, "#102b3c");
  ocean.addColorStop(0.58, "#0c1f2d");
  ocean.addColorStop(1, "#10171e");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, size, size);
  ctx.lineJoin = "round";
  ctx.lineWidth = 1.5;
  ctx.fillStyle = "#23323c";
  ctx.strokeStyle = "#506370";
  for (const ring of rings) {
    if (!ring.some(([x, y]) => x > 101 && x < 173 && y > 1 && y < 60)) continue;
    ctx.beginPath();
    for (const [x, y] of ring) ctx.lineTo(px(x), py(y));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.drawImage(
    pic,
    53 * 256 - centerX + size / 2,
    22 * 256 - centerY + size / 2,
  );
  ctx.strokeStyle = "#99c8e32e";
  ctx.lineWidth = 1.15;
  ctx.beginPath();
  for (let i = 0; i <= 180; i += 5) {
    ctx.moveTo(px(i), 0);
    ctx.lineTo(px(i), size);
    if (i <= 60) {
      ctx.moveTo(0, py(i));
      ctx.lineTo(size, py(i));
    }
  }
  ctx.stroke();
  const fade = ctx.createRadialGradient(
    size / 2,
    size / 2,
    size * 0.29,
    size / 2,
    size / 2,
    size * 0.5,
  );
  ctx.globalCompositeOperation = "destination-out";
  fade.addColorStop(0, "transparent");
  fade.addColorStop(1, "black");
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, size, size);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

export async function relief(signal: AbortSignal) {
  const { rings, heights, pic } = await readBasemap(signal);
  if (signal.aborted) throw Error("Cancelled");
  // ETOPO is sampled at 0.1 degrees. Both the mesh and its texture coordinates
  // follow Mercator northing. The extra perimeter outside the grid is flat.
  const geometry = new T.PlaneGeometry(1, 1, 362, 282);
  const xyz = geometry.getAttribute("position"),
    uv = geometry.getAttribute("uv");
  for (let row = 0; row < 283; row++) {
    const y = row === 0 ? 0 : row === 282 ? size : py(48 - (row - 1) / 10);
    for (let col = 0; col < 363; col++) {
      const x = col === 0 ? 0 : col === 362 ? size : px(120 + (col - 1) / 10);
      const i = row * 363 + col;
      const h =
        row && row < 282 && col && col < 362
          ? heights.charCodeAt((row - 1) * 361 + col - 1)
          : 0;
      xyz.setXYZ(
        i,
        (x - size / 2) * scale,
        seaLevel + h * 0.0055,
        (y - size / 2) * scale,
      );
      uv.setXY(i, x / size, 1 - y / size);
    }
  }
  geometry.computeVertexNormals();
  const material = new T.MeshStandardMaterial({
    map: chart(rings, pic),
    roughness: 1,
    transparent: true,
    depthWrite: false,
  });
  const ground = new T.Mesh(geometry, material);
  ground.renderOrder = -1;
  return ground;
}
