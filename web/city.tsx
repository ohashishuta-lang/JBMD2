import { language, tr } from "./i18n.ts";
import React, { useEffect, useRef, useState } from "react";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import "./city.css";

type Dataset = {
  title: string;
  source: string;
  year: number;
  attribution: string;
  license: string;
  buildings: [number, number[]][];
};
const bands = [
  {
    floor: 0,
    get label() {
      return tr("10 m 未満", "Under 10 m");
    },
    color: "#577da3",
  },
  { floor: 10, label: "10 – 20 m", color: "#609fc2" },
  { floor: 20, label: "20 – 30 m", color: "#64cfd2" },
  { floor: 30, label: "30 – 50 m", color: "#93e6c8" },
  {
    floor: 50,
    get label() {
      return tr("50 m 以上", "50 m and up");
    },
    color: "#f8c372",
  },
];
type Preset = "oblique" | "top" | "low";
const fmt = (n: number) => n.toLocaleString(tr("ja-JP", "en-GB"));
const label = (i: number) => "#" + String(i + 1).padStart(4, "0");

function parseCity(data: Dataset) {
  if (!data.buildings.length || !data.source.startsWith("https://"))
    throw Error("city");
  const bounds = new T.Box3();
  const counts = bands.map(() => 0);
  const blocks = data.buildings.map(([height, xy]) => {
    if (
      !(height > 0) ||
      !Number.isFinite(height) ||
      xy.length < 6 ||
      xy.length % 2 ||
      !xy.every(Number.isFinite)
    )
      throw Error("footprint");
    const points: T.Vector2[] = [];
    for (let i = 0; i < xy.length; i += 2)
      points.push(new T.Vector2(xy[i], xy[i + 1]));
    if (T.ShapeUtils.isClockWise(points)) points.reverse();
    const extent = new T.Box2().setFromPoints(points);
    const c = extent.getCenter(new T.Vector2());
    const roof = new T.Vector3(c.x, height, -c.y);
    bounds.expandByPoint(new T.Vector3(extent.min.x, 0, -extent.max.y));
    bounds.expandByPoint(new T.Vector3(extent.max.x, height, -extent.min.y));
    let band = 0;
    while (band + 1 < bands.length && height >= bands[band + 1].floor) band++;
    counts[band]++;
    return { height, band, points, roof, area: T.ShapeUtils.area(points) };
  });
  const heights = blocks.map((b) => b.height).sort((a, b) => a - b);
  const middle = Math.floor(heights.length / 2);
  const median =
    (heights[middle] + heights[Math.floor((heights.length - 1) / 2)]) / 2;
  const highest = heights[heights.length - 1];
  return { data, blocks, bounds, counts, median, highest };
}
type CityData = ReturnType<typeof parseCity>;

// Merge the extrusions into a single mesh. One contiguous triangle range
// per footprint is sufficient for colouring and picking without 1,344 draws.
function buildBlocks({ blocks }: CityData) {
  const xyz: number[] = [],
    outlines: number[] = [],
    owners: number[] = [];
  const spans = blocks.map(({ points, height }, id) => {
    const start = xyz.length / 3;
    const vertex = (i: number, h: number) =>
      xyz.push(points[i].x, h, -points[i].y);
    for (const [i, j, k] of T.ShapeUtils.triangulateShape(points, [])) {
      // Collinear decimal points may produce tiny inverted faces on the GPU.
      if (Math.abs(T.ShapeUtils.area([points[i], points[j], points[k]])) < 1e-6)
        continue;
      vertex(i, height);
      vertex(j, height);
      vertex(k, height);
    }
    for (let i = 0; i < points.length; i++) {
      const j = (i + 1) % points.length;
      vertex(i, 0);
      vertex(j, 0);
      vertex(j, height);
      vertex(i, 0);
      vertex(j, height);
      vertex(i, height);
      outlines.push(
        points[i].x,
        height + 0.1,
        -points[i].y,
        points[j].x,
        height + 0.1,
        -points[j].y,
      );
    }
    const end = xyz.length / 3;
    while (owners.length < end / 3) owners.push(id);
    return { start, end };
  });
  const geo = new T.BufferGeometry();
  geo.setAttribute("position", new T.Float32BufferAttribute(xyz, 3));
  const colors = new T.BufferAttribute(new Float32Array(xyz.length), 3);
  geo.setAttribute("color", colors);
  geo.computeVertexNormals();
  const mesh = new T.Mesh(
    geo,
    new T.MeshLambertMaterial({ vertexColors: true }),
  );
  mesh.castShadow = mesh.receiveShadow = true;
  const lines = new T.BufferGeometry();
  lines.setAttribute("position", new T.Float32BufferAttribute(outlines, 3));
  const edges = new T.LineSegments(
    lines,
    new T.LineBasicMaterial({
      color: 0xcceffc,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    }),
  );
  function paint(selected: number, filter: number) {
    const ink = new T.Color();
    spans.forEach(({ start, end }, id) => {
      const band = blocks[id].band;
      ink.set(
        id === selected
          ? "#fff5ba"
          : filter < 0 || band === filter
            ? bands[band].color
            : "#29435d",
      );
      for (let n = start; n < end; n++) {
        const shade = xyz[n * 3 + 1] === 0 ? 0.38 : 1;
        colors.setXYZ(n, ink.r * shade, ink.g * shade, ink.b * shade);
      }
    });
    colors.needsUpdate = true;
    edges.material.opacity = filter < 0 ? 0.24 : 0.12;
  }
  return { mesh, edges, owners, paint };
}

function mountCity(
  host: HTMLDivElement,
  city: CityData,
  pick: (id: number) => void,
  changeView: (v: Preset | null) => void,
  unavailable: () => void,
) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", { antialias: true });
  if (!context) throw Error("WebGL 2");
  const renderer = new T.WebGLRenderer({ canvas, context, antialias: true });
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 8000);
  const controls = new OrbitControls(camera, canvas);
  const sun = new T.DirectionalLight(0xfff6e6, 2.28);
  const events = new AbortController();
  let pending = 0,
    selected = -1,
    observer: ResizeObserver | undefined;
  function dispose() {
    events.abort();
    observer?.disconnect();
    controls.dispose();
    cancelAnimationFrame(pending);
    scene.traverse((obj) => {
      if (obj instanceof T.Mesh || obj instanceof T.Line) {
        obj.geometry.dispose();
        const mats: T.Material[] = Array.isArray(obj.material)
          ? obj.material
          : [obj.material];
        mats.forEach((m) => m.dispose());
      }
    });
    sun.shadow.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  }
  try {
    canvas.tabIndex = 0;
    host.append(canvas);
    const compass = host.querySelector<HTMLElement>(".city-compass")!;
    const marker = host.querySelector<HTMLElement>(".city-marker")!;
    const scale = host.querySelector<HTMLElement>(".city-scale")!;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    scene.background = new T.Color(0x071421);
    const extent = city.bounds.getSize(new T.Vector3());
    const span = Math.hypot(extent.x, extent.z);
    const district = buildBlocks(city);
    scene.add(district.mesh, district.edges);
    scene.add(new T.HemisphereLight(0xe4f4ff, 0x7eabdb, 1.65));
    sun.position.set(-span, span * 1.3, span * 0.55);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const half = span * 0.55;
    Object.assign(sun.shadow.camera, {
      left: -half,
      right: half,
      top: half,
      bottom: -half,
      near: 10,
      far: span * 3,
    });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias = 0.55;
    sun.shadow.bias = -0.0001;
    scene.add(sun);

    const ground = new T.Mesh(
      new T.PlaneGeometry(span * 6, span * 6),
      new T.MeshLambertMaterial({ color: 0x13283b }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.3;
    ground.receiveShadow = true;
    scene.add(ground);
    const grid = new T.GridHelper(5000, 50, 0x426984, 0x345069);
    grid.material.transparent = true;
    grid.material.opacity = 0.36;
    grid.material.depthWrite = false;
    scene.add(grid);
    controls.minPolarAngle = 0.0001;
    controls.maxPolarAngle = Math.PI * 0.458;
    controls.rotateSpeed = 0.58;
    controls.minZoom = 0.55;
    controls.maxZoom = 12;
    controls.screenSpacePanning = false;
    controls.maxTargetRadius = span * 0.55;
    controls.listenToKeyEvents(canvas);
    controls.keyPanSpeed = 32;
    let w = 0,
      h = 0;
    function draw() {
      pending = 0;
      if (!w || !h) return;
      renderer.render(scene, camera);
      const a = controls.getAzimuthalAngle();
      const north = Math.atan2(
        Math.sin(a),
        Math.cos(a) * Math.cos(controls.getPolarAngle()),
      );
      compass.style.transform = "rotate(" + north + "rad)";
      const px = (w * camera.zoom) / (camera.right - camera.left);
      const unit =
        [200, 100, 50, 20, 10, 5, 2, 1].find(
          (n) => n * px < Math.min(112, w * 0.26),
        ) ?? 1;
      scale.style.width = unit * px + "px";
      scale.textContent = unit + " m";
      if (selected < 0) {
        marker.hidden = true;
        return;
      }
      const q = city.blocks[selected].roof.clone().project(camera);
      const x = ((1 + q.x) * w) / 2,
        y = ((1 - q.y) * h) / 2;
      marker.hidden = x < 54 || x > w - 54 || y < 47 || y > h - 10;
      marker.style.left = x + "px";
      marker.style.top = y + "px";
    }
    function schedule() {
      if (!pending) pending = requestAnimationFrame(draw);
    }
    controls.addEventListener("change", schedule);
    // A click to inspect a roof should preserve the current preset.
    let moving = false;
    controls.addEventListener("start", () => {
      moving = true;
    });
    controls.addEventListener("change", () => {
      if (moving) changeView(null);
    });
    controls.addEventListener("end", () => {
      moving = false;
    });
    function resize() {
      w = host.clientWidth;
      h = host.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      const height = Math.max(span * 0.595, (span * 0.955 * h) / w);
      camera.left = (-height * w) / h / 2;
      camera.right = -camera.left;
      camera.top = height / 2;
      camera.bottom = -camera.top;
      camera.updateProjectionMatrix();
      schedule();
    }
    observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    function preset(view: Preset) {
      const [phi, theta] =
        view === "oblique"
          ? [0.97, -0.62]
          : view === "top"
            ? [0.0001, 0]
            : [1.215, 0.6];
      // Centre the asymmetric block in the preset's projection.
      if (view === "oblique") controls.target.set(-55, 15, -45);
      else if (view === "low") controls.target.set(30, 26, -48);
      else controls.target.set(0, 0, 0);
      camera.position
        .setFromSphericalCoords(span * 2, phi, theta)
        .add(controls.target);
      camera.zoom = view === "top" ? 0.85 : 1;
      camera.updateProjectionMatrix();
      controls.update();
      changeView(view);
      schedule();
    }
    function zoom(factor: number) {
      camera.zoom = T.MathUtils.clamp(
        camera.zoom * factor,
        controls.minZoom,
        controls.maxZoom,
      );
      camera.updateProjectionMatrix();
      controls.update();
      changeView(null);
      schedule();
    }
    function focus(id: number) {
      const target = city.blocks[id].roof.clone();
      target.y *= 0.5;
      camera.position.add(target).sub(controls.target);
      controls.target.copy(target);
      camera.zoom = 3.5;
      zoom(1);
    }
    const ray = new T.Raycaster();
    let down: PointerEvent | null = null;
    canvas.addEventListener(
      "pointerdown",
      (e) => {
        down = e.isPrimary && e.button === 0 ? e : null;
      },
      { signal: events.signal },
    );
    canvas.addEventListener(
      "pointerup",
      (e) => {
        if (
          !down ||
          down.pointerId !== e.pointerId ||
          Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 4
        )
          return;
        down = null;
        const rect = canvas.getBoundingClientRect();
        ray.setFromCamera(
          new T.Vector2(
            ((e.clientX - rect.left) / rect.width) * 2 - 1,
            1 - ((e.clientY - rect.top) / rect.height) * 2,
          ),
          camera,
        );
        const hit = ray.intersectObject(district.mesh, false)[0];
        pick(hit?.faceIndex == null ? -1 : district.owners[hit.faceIndex]);
      },
      { signal: events.signal },
    );
    canvas.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "+" || e.key === "-" || e.key === "=")
          zoom(e.key === "-" ? 0.8 : 1.25);
        if (e.key === "Escape") pick(-1);
        if (e.key.startsWith("Arrow")) changeView(null);
      },
      { signal: events.signal },
    );
    canvas.addEventListener("webglcontextlost", unavailable, {
      signal: events.signal,
    });
    preset("oblique");
    return {
      dispose,
      preset,
      zoom,
      focus,
      paint: (id: number, band: number) => {
        selected = id;
        district.paint(id, band);
        schedule();
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}

function District({ city }: { city: CityData }) {
  const views: Record<Preset, string> = {
    oblique: tr("斜め", "Tilt"),
    top: tr("真上", "Top"),
    low: tr("低角度", "Low"),
  };
  const { data, counts, blocks, bounds, median, highest } = city;
  const [selected, pick] = useState(-1);
  const [band, filter] = useState(-1);
  const [view, changeView] = useState<Preset | null>("oblique");
  const [flat, setFlat] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof mountCity> | null>(null);
  const block = blocks[selected];
  useEffect(() => {
    if (!host.current || flat) return;
    try {
      scene.current = mountCity(host.current, city, pick, changeView, () =>
        setFlat(true),
      );
      return () => {
        scene.current?.dispose();
        scene.current = null;
      };
    } catch {
      setFlat(true);
    }
  }, [city, flat]);
  const locale = language();
  useEffect(() => {
    const canvas = host.current?.querySelector("canvas");
    if (!canvas) return;
    canvas.setAttribute(
      "aria-label",
      tr(
        "街区の3D表示。矢印で移動、Shiftと矢印で回転、プラスとマイナスで拡大縮小",
        "3D district. Use the arrow keys to pan, Shift and arrows to rotate, and plus or minus to zoom.",
      ),
    );
  }, [city, flat, locale]);
  useEffect(() => {
    scene.current?.paint(selected, band);
  }, [selected, band, flat]);
  const width = bounds.max.x - bounds.min.x,
    depth = bounds.max.z - bounds.min.z;
  return (
    <section className="city-view">
      <div className="city-head">
        <div>
          <h1>
            {tr(data.title, "Chuo Ward, Sapporo")}
            <span>{tr("中心市街地", "Downtown")}</span>
          </h1>
          <p>
            {tr(
              `PLATEAU　${data.year}年度　/　屋根の輪郭と建物の高さから再現した街区`,
              `PLATEAU FY ${data.year} / Reconstructed from roof outlines and building heights`,
            )}
          </p>
        </div>
        {!flat && (
          <div
            className="city-views"
            aria-label={tr("都市の視点", "City camera")}
          >
            {(Object.keys(views) as Preset[]).map((k) => (
              <button
                key={k}
                aria-pressed={view === k}
                onClick={() => scene.current?.preset(k)}
              >
                {views[k]}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="city-body">
        {flat ? (
          <div className="city-flat">
            <div>
              {tr(
                "3Dを利用できないため平面図を表示中",
                "3D unavailable. Showing a flat map.",
              )}{" "}
              <button onClick={() => setFlat(false)}>
                {tr("再試行", "Retry")}
              </button>
            </div>
            <svg
              viewBox={[
                bounds.min.x - 10,
                bounds.min.z - 10,
                width + 20,
                depth + 20,
              ].join(" ")}
              aria-label={tr("街区の平面図", "District plan")}
            >
              {blocks.map(({ points, band: b }, i) => (
                <polygon
                  key={i}
                  points={points.map((p) => p.x + "," + -p.y).join(" ")}
                  onClick={() => pick(i)}
                  fill={
                    i === selected
                      ? "#fff5ba"
                      : band === -1 || band === b
                        ? bands[b].color
                        : "#29435d"
                  }
                />
              ))}
            </svg>
          </div>
        ) : (
          <div ref={host} className="city-stage">
            <div className="city-compass" aria-hidden="true">
              <b>N</b>
              <svg width="24" height="26" viewBox="0 0 24 26">
                <path d="M12 1 2 24 12 19Z" fill="#e3effb" />
                <path d="M12 1 22 24 12 19Z" fill="#65cbd3" />
              </svg>
            </div>
            <div className="city-scale" />
            <div className="city-marker" hidden={!block}>
              {block &&
                label(selected) + " · " + block.height.toFixed(1) + " m"}
            </div>
            <div className="city-zoom">
              <button
                aria-label={tr("街区を拡大", "Zoom in")}
                onClick={() => scene.current?.zoom(1.25)}
              >
                ＋
              </button>
              <button
                aria-label={tr("街区を縮小", "Zoom out")}
                onClick={() => scene.current?.zoom(0.8)}
              >
                −
              </button>
              <button
                aria-label={tr("街区の視点を戻す", "Reset district view")}
                title={tr("全体表示", "Fit to view")}
                onClick={() => scene.current?.preset("oblique")}
              >
                <svg
                  width="17"
                  height="17"
                  viewBox="0 0 18 18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                >
                  <path d="M2 7V2H7 M11 2H16V7 M16 11V16H11 M7 16H2V11" />
                </svg>
              </button>
            </div>
          </div>
        )}
        <aside className="city-panel">
          <section>
            <h2>
              {tr("収録範囲", "Extent")}
              <span>
                {tr("約", "≈")} {(width / 1000).toFixed(2)} ×{" "}
                {(depth / 1000).toFixed(2)} km
              </span>
            </h2>
            <div className="city-stats">
              <div>
                <small>{tr("建物数", "Buildings")}</small>
                <b>{fmt(blocks.length)}</b> {tr("棟", "")}
              </div>
              <div>
                <small>{tr("高さの中央値", "Median height")}</small>
                <b>{median.toFixed(1)}</b> m
              </div>
            </div>
          </section>
          <section className="city-dist">
            <h2>
              {tr("建物の高さ", "Height")}
              <span>
                {tr("区分を押して強調", "Select a range to highlight")}
              </span>
            </h2>
            {bands.map(({ label, color }, i) => (
              <button
                key={i}
                aria-pressed={i === band}
                onClick={() => filter(i === band ? -1 : i)}
              >
                <i style={{ background: color }} />
                <span>{label}</span>
                <span className="city-bar">
                  <span
                    style={{
                      background: color,
                      width: (counts[i] / Math.max(...counts)) * 100 + "%",
                    }}
                  />
                </span>
                <b>
                  {fmt(counts[i])} {tr("棟", "")}
                </b>
              </button>
            ))}
            <p>
              {tr("最高", "Tallest")} {highest.toFixed(1)}{" "}
              {tr("m　/　各区分の上限は含まない", "m · Upper bounds excluded")}
            </p>
          </section>
          <section className="city-selection">
            <h2>
              {tr("建物の詳細", "Building")}
              <span>
                <button
                  aria-label={tr("前の建物", "Previous building")}
                  onClick={() =>
                    pick(
                      selected < 0
                        ? blocks.length - 1
                        : (selected + blocks.length - 1) % blocks.length,
                    )
                  }
                >
                  ‹
                </button>
                <button
                  aria-label={tr("次の建物", "Next building")}
                  onClick={() => pick((selected + 1) % blocks.length)}
                >
                  ›
                </button>
              </span>
            </h2>
            {block ? (
              <div aria-live="polite">
                <div>
                  <strong>{label(selected)}</strong>
                  <b>{block.height.toFixed(1)} m</b>
                  <span>
                    {tr("投影面積 約", "Roof footprint ≈")}{" "}
                    {fmt(Math.round(block.area))} m²
                  </span>
                </div>
                <div>
                  {!flat && (
                    <button onClick={() => scene.current?.focus(selected)}>
                      {tr("中心に拡大", "Zoom to")}
                    </button>
                  )}
                  <button onClick={() => pick(-1)}>
                    {tr("選択解除", "Clear")}
                  </button>
                </div>
              </div>
            ) : (
              <p>
                {tr(
                  "建物をクリックまたはタップすると、高さと屋根の輪郭から求めた投影面積を表示します。",
                  "Select a building to see its height and estimated footprint from the roof outline.",
                )}
              </p>
            )}
          </section>
        </aside>
        <div className="city-bottom">
          <span>
            {flat
              ? tr("北が上", "North up")
              : tr(
                  "ドラッグで回転　Shift＋ドラッグで移動　スクロールで拡縮",
                  "Drag to orbit · Shift-drag to pan · Scroll to zoom",
                )}
          </span>
          <span>
            <a href={data.source} target="_blank" rel="noreferrer">
              {tr(
                data.attribution,
                "Adapted from © City of Sapporo | MLIT Project PLATEAU",
              )}
            </a>{" "}
            {tr("・", " · ")}{" "}
            <a
              href="https://creativecommons.org/licenses/by/4.0/"
              target="_blank"
              rel="noreferrer"
            >
              {data.license}
            </a>
          </span>
        </div>
      </div>
      <p className="city-info">
        {tr(
          "景観閲覧専用。建物の外形と高さを簡略化し、平坦な地面に表示しています。演習と連動しません。",
          "For viewing only. Buildings have simplified outlines and heights on flat ground. This view is independent of the exercise.",
        )}
      </p>
    </section>
  );
}

export function City() {
  const [data, show] = useState<CityData | null>(null);
  const [error, fail] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    fail(false);
    fetch("/city.json", { signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok) throw Error("city");
        const data = parseCity(await r.json());
        if (!ctrl.signal.aborted) show(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true);
      });
    return () => ctrl.abort();
  }, [attempt]);
  if (error)
    return (
      <div role="alert" className="warn">
        {tr(
          "街区データが読み込めません。",
          "Could not load the district data.",
        )}
        <button onClick={() => retry((n) => n + 1)}>
          {tr("再試行", "Retry")}
        </button>
      </div>
    );
  return data ? (
    <District city={data} />
  ) : (
    <p role="status">{tr("街区を読み込み中…", "Loading district…")}</p>
  );
}
