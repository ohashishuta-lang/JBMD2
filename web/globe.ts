import { tr, language } from "./i18n.ts";
import { placeName } from "./japan";
import * as T from "three";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { craft, sizeCraft, worldPerPixel } from "./model";
import { earth, makeEarth, starField } from "./terrain";
import { artwork, snapshot } from "./replay";
import type { Layer } from "./replay";
import type { Frame } from "./chart";

export type Angle = "wide" | "over" | "follow" | "world";
export type SceneData = {
  frames: Frame[];
  time: number;
  focus: string;
  layer: Layer;
  trails: boolean;
  liveSpeed: number;
};
export const inks: Record<string, string> = {
  "T-07": "#6ef0f2",
  "T-12": "#ffb461",
  "T-23": "#b9acff",
};
const cityPoints: [string, number, number][] = [
  ["東京", 139.69, 35.69],
  ["札幌", 141.35, 43.06],
  ["大阪", 135.5, 34.69],
  ["福岡", 130.4, 33.59],
  ["那覇", 127.68, 26.21],
  ["仙台", 140.87, 38.27],
];
const yAxis = new T.Vector3(0, 1, 0);
function line(color: string, opacity: number, dashed = false) {
  const options = { color, opacity, transparent: true, depthWrite: false };
  const material = dashed
    ? new T.LineDashedMaterial({ ...options, dashSize: 0.008, gapSize: 0.006 })
    : new T.LineBasicMaterial(options);
  return new T.Line(new T.BufferGeometry(), material);
}
function setPoints(object: T.Line, points: T.Vector3[]) {
  const geometry = object.geometry;
  const len = points.length;
  if (
    !geometry.attributes.position ||
    geometry.attributes.position.count !== len
  ) {
    object.geometry.dispose();
    object.geometry = new T.BufferGeometry();
  }
  object.geometry.setFromPoints(points);
  object.frustumCulled = false;
  if (object.material instanceof T.LineDashedMaterial)
    object.computeLineDistances();
}
function release(root: T.Object3D) {
  const seen = new Set<T.Material>();
  root.traverse((item) => {
    if (
      item instanceof T.Mesh ||
      item instanceof T.Line ||
      item instanceof T.Points
    ) {
      item.geometry.dispose();
      const mats: T.Material[] = Array.isArray(item.material)
        ? item.material
        : [item.material];
      for (const mat of mats)
        if (!seen.has(mat)) {
          seen.add(mat);
          if ("map" in mat && mat.map instanceof T.Texture) mat.map.dispose();
          mat.dispose();
        }
    }
  });
}
function buildGlyph(id: string) {
  const color = inks[id];
  const group = new T.Group();
  const model = craft(color);
  // A fixed-width line stays visible on high-density screens. Reuse the
  // instance buffer when moving the playhead rather than allocating per frame.
  const trail = new Line2(
    new LineGeometry().setPositions(new Float32Array(6 * 256)),
    new LineMaterial({ color, transparent: true, depthWrite: false }),
  );
  trail.frustumCulled = false;
  const history = line(color, 0.9, true);
  const vertical = line(color, 0.46, true);
  const foot = new T.Mesh(
    new T.RingGeometry(0.005, 0.0065, 32),
    new T.MeshBasicMaterial({
      side: T.DoubleSide,
      color,
      transparent: true,
      opacity: 0.8,
    }),
  );
  const mark = new T.Mesh(
    new T.OctahedronGeometry(0.009),
    new T.MeshBasicMaterial({ color }),
  );
  const glow = new T.Mesh(
    new T.OctahedronGeometry(0.015),
    new T.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.5,
      wireframe: true,
    }),
  );
  group.add(model, trail, history, vertical, foot, mark, glow);
  const label = document.createElement("button");
  label.className = "orb-label";
  label.textContent = id;
  label.style.setProperty("--ink", color);
  return { group, label, model, trail, history, vertical, foot, mark, glow };
}

export function mountGlobe(
  host: HTMLDivElement,
  initial: SceneData,
  select: (id: string) => void,
  ready: () => void,
  failed: () => void,
  manual: () => void,
) {
  const renderer = new T.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  const canvas = renderer.domElement;
  renderer.setClearColor(0x030b16);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(36, 1, 0.002, 20);
  const signal = new AbortController();
  const light = new T.DirectionalLight(0xfff6e4, 2.45);
  light.position.copy(earth(112, 56)).multiplyScalar(4);
  scene.add(
    new T.HemisphereLight(0xc9eeff, 0x82aaca, 1.65),
    light,
    starField(),
  );
  host.append(canvas);
  const overlay = document.createElement("div");
  overlay.className = "orb-names";
  host.append(overlay);
  const cities = cityPoints.map(([name, x, y]) => {
    const el = document.createElement("span");
    overlay.append(el);
    return { el, name, pos: earth(x, y, 0.004) };
  });
  const glyphs = new Map(
    Object.keys(inks).map((id) => {
      const g = buildGlyph(id);
      scene.add(g.group);
      overlay.append(g.label);
      g.label.onclick = () => select(id);
      return [id, g] as const;
    }),
  );
  let data = initial,
    heading = 0,
    tilt = 54,
    zoom = 1,
    angle: Angle | "free" = "wide";
  let aim = earth(138, 36),
    needsDraw = 0,
    disposed = false,
    loaded = false;
  let tickStart = performance.now();
  let w = 0,
    h = 0;
  const occupied: [number, number][] = [];
  function positionLabel(el: HTMLElement, pos: T.Vector3, cityName?: string) {
    const ndc = pos.clone().project(camera);
    const ray = pos.clone().sub(camera.position);
    const nearest = T.MathUtils.clamp(
      -camera.position.dot(ray) / ray.lengthSq(),
      0,
      1,
    );
    const beyond =
      camera.position.clone().addScaledVector(ray, nearest).length() < 0.999;
    const x = ((ndc.x + 1) * w) / 2,
      y = ((1 - ndc.y) * h) / 2;
    el.hidden =
      ndc.z > 1 ||
      ndc.z < -1 ||
      x < 16 ||
      x > w - 16 ||
      y < 14 ||
      y > h - 16 ||
      beyond ||
      (!!cityName &&
        (angle === "world" ||
          (w < 450 && cityName !== "東京" && cityName !== "札幌")));
    if (el.hidden) return;
    if (cityName) {
      if (
        occupied.some(
          ([a, b]) =>
            Math.abs(a - x) < (locale === "en" ? 60 : 36) &&
            Math.abs(b - y) < 15,
        )
      ) {
        el.hidden = true;
        return;
      }
      occupied.push([x, y]);
    } else {
      if (angle === "follow" && el.dataset.active === "true") {
        el.hidden = true;
        return;
      }
      const side = el.textContent === "T-12" ? -1 : 1;
      const dx = side < 0 ? -64 : 10;
      let top = y - 36;
      if (top < 52 || el.textContent === "T-23") top = y + 16;
      const left = T.MathUtils.clamp(x + dx, 5, w - 51);
      if (
        occupied.some(
          ([a, b]) => Math.abs(a - left) < 49 && Math.abs(b - top) < 24,
        )
      )
        top += top > y ? -52 : 52;
      el.style.margin = "0";
      el.style.transform = `translate(${Math.round(left)}px,${Math.round(top)}px)`;
      el.style.setProperty("--sx", String(side));
      el.style.setProperty("--sy", top > y ? "-1" : "1");
      el.dataset.below = String(top > y);
      el.dataset.left = String(side < 0);
      occupied.push([left, top]);
      return;
    }
    el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
  }
  function draw() {
    needsDraw = 0;
    if (disposed || !w || !h || !loaded) return;
    // Smooth only the artwork between live ticks. Never advance the recorded
    // state, the playhead or either observer before the next committed tick.
    const animate = data.liveSpeed > 0 && data.layer === "control";
    const fraction = animate
      ? Math.min(
          0.999,
          ((performance.now() - tickStart) * data.liveSpeed) / 1000,
        )
      : 0;
    const visualTime = data.time + fraction;
    const poses = snapshot(data.frames, data.time, data.layer, fraction);
    const chosen = poses.find((p) => p.id === data.focus);
    const tracking = angle === "follow" && chosen;
    if (tracking) aim = earth(tracking.lon, tracking.lat, tracking.height);
    else if (angle !== "free") aim = earth(138, 36);
    const up = aim.clone().normalize();
    const east = yAxis.clone().cross(up).normalize(),
      north = up.clone().cross(east);
    const b = (heading * Math.PI) / 180;
    const backward = north
      .clone()
      .multiplyScalar(-Math.cos(b))
      .addScaledVector(east, Math.sin(b));
    const t =
      ((tracking ? 67 : angle === "follow" ? 54 : tilt) * Math.PI) / 180;
    const aspect = Math.min(1, w / h / 1.65);
    const dist =
      (tracking
        ? 0.15
        : angle === "world"
          ? 3.55
          : angle === "over"
            ? 0.96
            : 0.79) /
      aspect /
      zoom;
    camera.position
      .copy(aim)
      .addScaledVector(up, Math.cos(t) * dist)
      .addScaledVector(backward, Math.sin(t) * dist);
    camera.up
      .copy(up)
      .multiplyScalar(Math.sin(t))
      .addScaledVector(backward, -Math.cos(t));
    camera.lookAt(aim);
    camera.updateMatrixWorld();
    occupied.length = 0;
    for (const [id, g] of glyphs) {
      const p = poses.find((x) => x.id === id);
      g.group.visible = !!p;
      g.label.hidden = true;
      if (!p) continue;
      const control = data.layer === "control";
      const point = earth(p.lon, p.lat, p.height);
      const base = earth(p.lon, p.lat, 0.007);
      g.model.visible = control;
      g.mark.visible = g.glow.visible = !control;
      g.mark.position.copy(point);
      g.glow.position.copy(point);
      g.model.position.copy(point);
      const direction = (at: number) => earth(...artwork(id, at));
      const tangent = direction(visualTime + 0.02).sub(
        direction(visualTime - 0.02),
      );
      if (tangent.lengthSq() > 0)
        g.model.quaternion.setFromUnitVectors(yAxis, tangent.normalize());
      const active = id === data.focus;
      sizeCraft(g.model, camera, h, active, !!tracking, 0.014);
      const symbolScale = Math.min(1, worldPerPixel(point, camera, h) * 500);
      g.mark.scale.setScalar(symbolScale);
      g.glow.scale.setScalar(symbolScale);
      g.foot.position.copy(base);
      g.foot.scale.setScalar(
        Math.min(1, worldPerPixel(base, camera, h) * 1000),
      );
      g.foot.quaternion.setFromUnitVectors(
        new T.Vector3(0, 0, 1),
        base.clone().normalize(),
      );
      g.vertical.visible = g.foot.visible = active || data.trails;
      setPoints(g.vertical, [base, point]);
      g.trail.visible = control && data.trails && p.trail.length > 1;
      g.history.visible = !control && data.trails && p.trail.length > 1;
      if (g.trail.visible || g.history.visible) {
        const path = p.trail.map((q) => earth(...q));
        if (control) {
          const geo = g.trail.geometry;
          const start = geo.getAttribute("instanceStart"),
            end = geo.getAttribute("instanceEnd");
          geo.instanceCount = Math.min(start.count, path.length - 1);
          for (let i = 0; i < geo.instanceCount; i++) {
            const a = path[i],
              b = path[i + 1];
            start.setXYZ(i, a.x, a.y, a.z);
            end.setXYZ(i, b.x, b.y, b.z);
          }
          start.needsUpdate = true;
          end.needsUpdate = true;
          g.trail.material.linewidth = active ? 2.1 : 1.35;
          g.trail.material.opacity = active ? 0.97 : 0.75;
        } else {
          setPoints(g.history, path);
          g.history.material.opacity = active ? 1 : 0.82;
        }
      }
      g.label.textContent = p.inconsistent ? id + " !" : id;
      g.label.style.setProperty("--ink", p.inconsistent ? "#ff908b" : inks[id]);
      g.label.dataset.active = String(active);
      g.label.setAttribute("aria-label", tr(`${id} を選択`, `Select ${id}`));
      positionLabel(g.label, point);
    }
    for (const city of cities) positionLabel(city.el, city.pos, city.name);
    renderer.render(scene, camera);
    if (animate && fraction < 0.999) schedule();
  }
  function schedule() {
    if (!needsDraw && !disposed) needsDraw = requestAnimationFrame(draw);
  }
  function resize() {
    w = host.clientWidth;
    h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    schedule();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  const onLoss = (e: Event) => {
    e.preventDefault();
    if (!disposed) failed();
  };
  canvas.addEventListener("webglcontextlost", onLoss);
  makeEarth(signal.signal)
    .then((world) => {
      if (disposed) {
        release(world);
        return;
      }
      scene.add(world);
      loaded = true;
      schedule();
      ready();
    })
    .catch(() => {
      if (!disposed) failed();
    });
  let drag: { x: number; y: number; id: number; pan: boolean } | null = null;
  function orbit(dx: number, dy: number, pan: boolean) {
    if (angle !== "free") {
      if (angle === "follow") {
        tilt = 60;
        zoom = 2.2;
      }
      if (angle === "world") zoom = (zoom * 0.79) / 3.55;
      if (angle === "over") zoom = (zoom * 0.79) / 0.96;
      angle = "free";
      manual();
    }
    if (pan) {
      const center = aim.clone().normalize();
      const east = yAxis.clone().cross(center).normalize(),
        north = center.clone().cross(east);
      const rot = (heading * Math.PI) / 180;
      center
        .addScaledVector(
          east,
          ((-dx * Math.cos(rot) - dy * Math.sin(rot)) * 0.001) / zoom,
        )
        .addScaledVector(
          north,
          ((dy * Math.cos(rot) - dx * Math.sin(rot)) * 0.001) / zoom,
        )
        .normalize();
      if (Math.abs(center.y) < 0.998) aim.copy(center);
    } else {
      heading += dx * 0.36;
      tilt = T.MathUtils.clamp(tilt + dy * 0.28, 1, 82);
    }
    schedule();
  }
  function magnify(factor: number) {
    zoom = T.MathUtils.clamp(
      zoom * factor,
      angle === "world" ? 0.75 : 0.165,
      angle === "world" ? 2.5 : 3.5,
    );
    schedule();
  }
  canvas.onpointerdown = (e) => {
    if (!e.isPrimary) return;
    canvas.setPointerCapture(e.pointerId);
    drag = {
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      pan: e.shiftKey || e.button === 2,
    };
  };
  canvas.onpointermove = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    orbit(e.clientX - drag.x, e.clientY - drag.y, drag.pan);
    drag.x = e.clientX;
    drag.y = e.clientY;
  };
  canvas.onlostpointercapture = () => {
    drag = null;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      magnify(Math.exp(-e.deltaY * 0.001));
    },
    { passive: false, signal: signal.signal },
  );
  canvas.tabIndex = 0;
  let locale = language();
  function localize() {
    locale = language();
    canvas.setAttribute(
      "aria-label",
      tr(
        "3D地球。矢印で回転、Shiftと矢印で移動、プラスとマイナスで拡大縮小",
        "3D globe. Use arrow keys to rotate, Shift and arrows to pan, plus and minus to zoom.",
      ),
    );
    for (const city of cities) city.el.textContent = placeName(city.name);
  }
  localize();
  canvas.onkeydown = (e) => {
    const directions: Record<string, number[]> = {
      ArrowRight: [20, 0],
      ArrowLeft: [-20, 0],
      ArrowUp: [0, -20],
      ArrowDown: [0, 20],
    };
    if (Object.hasOwn(directions, e.key)) {
      const [x, y] = directions[e.key];
      orbit(x, y, e.shiftKey);
      e.preventDefault();
    }
    if (e.key === "+" || e.key === "-") magnify(e.key === "+" ? 1.25 : 0.8);
  };
  return {
    update(next: SceneData) {
      if (language() !== locale) localize();
      if (
        next.time !== data.time ||
        next.liveSpeed !== data.liveSpeed ||
        next.frames[0]?.run !== data.frames[0]?.run
      )
        tickStart = performance.now();
      data = next;
      schedule();
    },
    camera(next: Angle) {
      angle = next;
      tilt = angle === "wide" ? 54 : angle === "follow" ? 67 : 1;
      heading = 0;
      zoom = 1;
      schedule();
    },
    magnify,
    dispose() {
      disposed = true;
      signal.abort();
      observer.disconnect();
      cancelAnimationFrame(needsDraw);
      canvas.removeEventListener("webglcontextlost", onLoss);
      release(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      overlay.remove();
    },
  };
}
