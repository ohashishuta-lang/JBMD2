import * as T from "three";

const rad = Math.PI / 180;
export function earth(lon: number, lat: number, height = 0) {
  const a = lon * rad,
    b = lat * rad;
  return new T.Vector3(
    Math.cos(a) * Math.cos(b),
    Math.sin(b),
    -Math.sin(a) * Math.cos(b),
  ).multiplyScalar(1 + height);
}

async function get(path: string, signal: AbortSignal) {
  const res = await fetch(path, { signal });
  if (!res.ok) throw Error("Map asset " + path);
  return res;
}
function texture(el: HTMLCanvasElement) {
  const t = new T.CanvasTexture(el);
  t.colorSpace = T.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function baseMap(land: number[][][]) {
  const canvas = document.createElement("canvas");
  canvas.width = 4096;
  canvas.height = 2048;
  const ctx = canvas.getContext("2d")!;
  const scale = canvas.width / 360;
  const ocean = ctx.createLinearGradient(0, 0, 0, 2048);
  ocean.addColorStop(0, "#173857");
  ocean.addColorStop(0.43, "#0b2840");
  ocean.addColorStop(1, "#143955");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, 4096, 2048);
  ctx.fillStyle = "#304c5b";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#608498";
  ctx.lineWidth = 0.65;
  for (const ring of land) {
    ctx.beginPath();
    for (const [x, y] of ring) ctx.lineTo((x + 180) * scale, (90 - y) * scale);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // Texture-space graticule follows the sphere without line z-fighting.
  ctx.strokeStyle = "rgba(111,178,212,.34)";
  ctx.lineWidth = 0.58;
  ctx.beginPath();
  for (let i = 0; i <= 360; i += 5) {
    ctx.moveTo(i * scale, 0);
    ctx.lineTo(i * scale, 2048);
    ctx.moveTo(0, i * scale);
    ctx.lineTo(4096, i * scale);
  }
  ctx.stroke();
  return texture(canvas);
}

// Both 3D views use the same offline map, relief grid and background coasts.
export async function readBasemap(signal: AbortSignal) {
  const pic = new Image();
  pic.src = "/japan.svg";
  const [rings, heightText] = await Promise.all([
    get("/land.json", signal).then((r) => r.json()),
    get("/relief.txt", signal).then((r) => r.text()),
    pic.decode(),
  ]);
  const heights = atob(heightText.trim());
  if (
    heights.length !== 361 * 281 ||
    !Array.isArray(rings) ||
    !rings.length ||
    pic.naturalWidth !== 1792 ||
    pic.naturalHeight !== 1792
  )
    throw Error("Map data");
  if (signal.aborted) throw Error("Cancelled");
  return { rings: rings as number[][][], heights, pic };
}

export async function makeEarth(signal: AbortSignal) {
  const { rings, heights, pic } = await readBasemap(signal);
  const world = new T.Group();
  const sea = new T.Mesh(
    new T.SphereGeometry(1, 256, 128),
    new T.MeshBasicMaterial({ map: baseMap(rings) }),
  );
  world.add(sea);
  // GSI XYZ uses Web Mercator. Remap the texture per vertex instead of
  // stretching it across geographic latitude. Heights are display only.
  const relief = new T.PlaneGeometry(1, 1, 360, 280);
  const attr = relief.getAttribute("position"),
    uv = relief.getAttribute("uv");
  for (let i = 0; i < attr.count; i++) {
    const x = 120 + (i % 361) * 0.1,
      y = 48 - Math.floor(i / 361) * 0.1;
    const h = heights.charCodeAt(i);
    const p = earth(x, y, 0.00035 + h * 0.000036);
    attr.setXYZ(i, p.x, p.y, p.z);
    const merc = (1 - Math.asinh(Math.tan(y * rad)) / Math.PI) * 32;
    uv.setXY(i, (((x + 180) / 360) * 64 - 53) / 7, 1 - (merc - 22) / 7);
  }
  relief.computeVertexNormals();
  const tiles = new T.Texture(pic);
  tiles.colorSpace = T.SRGBColorSpace;
  tiles.anisotropy = 4;
  tiles.needsUpdate = true;
  const local = new T.Mesh(
    relief,
    new T.MeshStandardMaterial({
      map: tiles,
      transparent: true,
      depthWrite: false,
      roughness: 1,
      opacity: 0.93,
    }),
  );
  local.renderOrder = 1;
  world.add(local);
  const atmosphere = new T.Mesh(
    new T.SphereGeometry(1.023, 128, 80),
    new T.ShaderMaterial({
      transparent: true,
      side: T.BackSide,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader: `varying float glow;
    void main(){ vec4 p=modelViewMatrix*vec4(position,1.);
      glow=abs(dot(normalize(normalMatrix*normal),normalize(-p.xyz)));
      gl_Position=projectionMatrix*p; }`,
      fragmentShader: `varying float glow;
    void main(){gl_FragColor=vec4(.17,.60,.94,smoothstep(.0,.21,glow)*.63);}`,
    }),
  );
  world.add(atmosphere);
  return world;
}
export function starField() {
  let seed = 71;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const vertices: number[] = [];
  for (let i = 0; i < 6300; i++) {
    const p = earth(rand() * 360, Math.asin(rand() * 2 - 1) / rad, 6);
    vertices.push(p.x, p.y, p.z);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  return new T.Points(
    geo,
    new T.PointsMaterial({
      size: 1.25,
      sizeAttenuation: false,
      color: 0xbad7f2,
      opacity: 0.54,
      transparent: true,
      depthWrite: false,
    }),
  );
}
