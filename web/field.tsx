import { tr, language } from "./i18n.ts";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { relief, places } from "./relief";
import { JapanMap, useMap, placeName } from "./japan";
import { Glyph } from "./icons";
import { craft, sizeCraft, worldPerPixel } from "./model";
import { position, hz, type Run, type Point } from "./experiment";
import "./field.css";

type View = "統制" | "発信" | "受信" | "重ねる";
type Camera = "斜め" | "俯瞰" | "追従" | "自由";
type Props = {
  lockedView?: View;
  sides: [boolean, boolean];
  maximize: () => void;
  full: boolean;
  run: Run;
  time: number;
  index: number;
  select: (n: number) => void;
};
type Data = Props & {
  view: View;
  camera: Camera;
  trails: boolean;
  names: boolean;
  raised: boolean;
  reset: number;
};
export const tones = ["#ff8a64", "#64b9ff"];
const up = new T.Vector3(0, 1, 0);
const showsMotion = (view: View) => view === "統制" || view === "重ねる";
const presets = [
  ["斜め", "R", "Tilt", () => tr("初期視点に戻す", "Reset camera")],
  [
    "俯瞰",
    "N",
    "Top",
    () => tr("北を上に日本列島を表示", "Show Japan with north up"),
  ],
  [
    "追従",
    "F",
    "Follow",
    () => tr("選択した航跡に追従", "Follow selected track"),
  ],
] as const;
const viewLabels: Record<View, string> = {
  統制: "Control",
  発信: "Source",
  受信: "Receiver",
  重ねる: "Overlay",
};

// Keep one segment buffer per body for the duration of the scene.
function trail(color: string) {
  const line = new Line2(
    new LineGeometry().setPositions(new Float32Array(3 * 610)),
    new LineMaterial({ color, transparent: true, depthWrite: false }),
  );
  line.frustumCulled = false;
  const geo = line.geometry,
    from = geo.getAttribute("instanceStart"),
    to = geo.getAttribute("instanceEnd");
  function put(list: Point[], active: boolean) {
    geo.instanceCount = Math.min(from.count, list.length - 1);
    line.visible = geo.instanceCount > 0;
    for (let i = 0; i < geo.instanceCount; i++) {
      from.setXYZ(i, ...list[i]);
      to.setXYZ(i, ...list[i + 1]);
    }
    from.needsUpdate = true;
    to.needsUpdate = true;
    line.material.linewidth = active ? 2.6 : 1.8;
    line.material.opacity = active ? 1 : 0.89;
  }
  return { line, put };
}
function path(color: string, opacity: number, dashed = false) {
  const material = dashed
    ? new T.LineDashedMaterial({
        color,
        transparent: true,
        opacity,
        dashSize: 0.37,
        gapSize: 0.33,
      })
    : new T.LineBasicMaterial({ color, transparent: true, opacity });
  const geo = new T.BufferGeometry();
  const points = new T.BufferAttribute(new Float32Array(610 * 3), 3);
  geo.setAttribute("position", points);
  const distances = new T.BufferAttribute(new Float32Array(610), 1);
  geo.setAttribute("lineDistance", distances);
  const line = new T.Line(geo, material);
  line.frustumCulled = false;
  function put(list: Point[]) {
    let d = 0;
    list.forEach(([x, y, z], i) => {
      points.setXYZ(i, x, y, z);
      if (dashed && i > 0) {
        const a = list[i - 1];
        d += Math.hypot(a[0] - x, a[1] - y, a[2] - z);
      }
      distances.setX(i, d);
    });
    points.needsUpdate = true;
    distances.needsUpdate = true;
    geo.setDrawRange(0, list.length);
    line.visible = list.length > 1;
  }
  return { line, put };
}
function glyph(side: number, container: HTMLDivElement) {
  const color = tones[side];
  const model = craft(color);
  const actual = trail(color),
    drop = path(color, 0.44, true),
    history = path(color, 0.72, true);
  const ring = new T.Mesh(
    new T.RingGeometry(0.61, 0.68, 36),
    new T.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.88,
      side: T.DoubleSide,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  const measured = new T.Mesh(
    new T.OctahedronGeometry(0.66),
    new T.MeshBasicMaterial({ color, wireframe: true }),
  );
  const group = new T.Group();
  group.add(model, actual.line, history.line, drop.line, ring, measured);
  const button = document.createElement("button");
  button.style.setProperty("--tone", color);
  button.className = "lf-marker";
  button.hidden = true;
  container.append(button);
  function hide() {
    if (button.hidden) return;
    button.hidden = true;
    button.textContent = "";
    button.removeAttribute("aria-label");
    button.removeAttribute("aria-pressed");
    button.onclick = null;
  }
  return { group, model, actual, history, drop, ring, measured, button, hide };
}
function mount(
  host: HTMLDivElement,
  initial: Data,
  free: () => void,
  status: (s: "ready" | "map" | "webgl") => void,
) {
  const gl = new T.WebGLRenderer({ antialias: true, alpha: true });
  gl.setPixelRatio(Math.min(2, window.devicePixelRatio));
  const canvas = gl.domElement;
  canvas.tabIndex = 0;
  const scene = new T.Scene();
  scene.background = new T.Color(0x10171e);
  scene.fog = new T.Fog(0x10171e, 99, 201);
  const light = new T.DirectionalLight(0xf9f3e2, 2.1);
  light.position.set(4, 26, 10);
  scene.add(light, new T.HemisphereLight(0xc2efff, 0x6686b3, 1.75));
  const camera = new T.PerspectiveCamera(35, 1, 0.15, 320);
  host.append(canvas);
  const names = places.map(({ dir }) => {
    const el = document.createElement("span");
    el.className =
      "lf-place " + (dir === 0 ? "ocean" : dir < 0 ? "west" : "east");
    el.hidden = true;
    host.append(el);
    return el;
  });
  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = 1.52;
  controls.minDistance = 9;
  controls.maxDistance = 175;
  controls.screenSpacePanning = false;
  controls.maxTargetRadius = 38;
  const glyphs = Array.from({ length: 6 }, (_, n) => glyph(n % 2, host));
  for (const g of glyphs) scene.add(g.group);

  // The WebGL scene survives language changes, preserving the camera and
  // playback position. Its DOM overlay is outside the React render tree.
  let locale = language();
  function localize() {
    locale = language();
    canvas.setAttribute(
      "aria-label",
      tr(
        "日本列島と模擬航跡。ドラッグで回転、Shiftとドラッグで移動、ホイールで拡大・縮小。Fで追従、Nで俯瞰、Rで初期視点",
        "Japan and simulated tracks. Drag to orbit, Shift-drag to pan, scroll to zoom. F to follow, N for top view, R to reset.",
      ),
    );
    for (const g of glyphs) {
      g.button.title = tr(
        "クリックで選択、ダブルクリックで追従",
        "Click to select, double-click to follow",
      );
    }
    names.forEach((el, i) => {
      el.textContent = placeName(places[i].name);
      if (!places[i].dir) el.style.letterSpacing = tr("", ".09em");
    });
  }
  localize();
  const pulses = Array.from(
    { length: 3 },
    () =>
      new T.Mesh(
        new T.RingGeometry(0.9, 1, 60),
        new T.MeshBasicMaterial({
          color: 0xfff2be,
          side: T.DoubleSide,
          transparent: true,
          depthWrite: false,
        }),
      ),
  );
  for (const ring of pulses) scene.add(ring);
  let data = initial,
    w = 0,
    h = 0,
    raf = 0,
    disposed = false,
    previous = "";
  let terrain: ((enabled: boolean) => void) | undefined;
  const controller = new AbortController();
  const fail = () => status("webgl");
  relief(controller.signal)
    .then((ground) => {
      if (disposed) {
        ground.geometry.dispose();
        ground.material.map?.dispose();
        ground.material.dispose();
        return;
      }
      scene.add(ground);
      // The outer border is at sea level. Retain the map's original heights
      // to switch relief on and off without fetching or rebuilding its texture.
      const xyz = ground.geometry.getAttribute("position");
      const heights = Float32Array.from({ length: xyz.count }, (_, i) =>
        xyz.getY(i),
      );
      let raised = true;
      terrain = (enabled) => {
        if (enabled === raised) return;
        for (let i = 0; i < xyz.count; i++)
          xyz.setY(i, enabled ? heights[i] : heights[0]);
        xyz.needsUpdate = true;
        ground.geometry.computeVertexNormals();
        raised = enabled;
      };
      schedule();
    })
    .catch(() => {
      if (!disposed) status("map");
    });
  function schedule() {
    if (!disposed && !raf) raf = requestAnimationFrame(draw);
  }
  function draw() {
    raf = 0;
    if (!w || !h || disposed || !terrain) return;
    terrain(data.raised);
    const { run, index, time, view, camera: angle, trails } = data;
    const showActual = showsMotion(view);
    const t = Math.min(run.frames.length - 1, Math.floor(time));
    const packets =
      view === "発信" ? run.frames[t].source : run.frames[t].receiver;
    const tracks = run.tracks;
    const focus = showActual
      ? position(tracks[index], time)
      : packets[index]?.point;
    const follow = angle === "追従" && data.sides[tracks[index].side] && focus;
    const mode = angle + "/" + data.reset + "/" + !!follow + "/" + w + "/" + h;
    if (angle !== "自由" && (mode !== previous || follow)) {
      const scale = Math.max(w < 470 ? 1.3 : 1, 1.12 / camera.aspect);
      if (follow) {
        controls.target.set(...follow);
        camera.position
          .copy(controls.target)
          .add(new T.Vector3(-5, 13, -12).multiplyScalar(Math.min(1.6, scale)));
      } else {
        controls.target.set(-1, angle === "俯瞰" ? 0 : 6.5, w < 470 ? 5 : 2.6);
        camera.position
          .copy(controls.target)
          .add(
            (angle === "俯瞰"
              ? new T.Vector3(0, 115, 1)
              : new T.Vector3(w < 470 ? 0 : 6, 57, 60)
            ).multiplyScalar(scale),
          );
      }
      controls.update();
    }
    previous = mode;
    camera.updateMatrixWorld();
    host.parentElement?.style.setProperty(
      "--north",
      controls.getAzimuthalAngle() + "rad",
    );
    const labels: { x: number; y: number }[] = [];
    const visible = tracks
      .map((track, i) => ({
        i,
        track,
        p: showActual ? position(track, time) : null,
        q: packets[i]?.point,
      }))
      .filter(
        ({ p, q, track }) =>
          data.sides[track.side] && (p || (view !== "統制" && q)),
      );
    // Stale reports can keep earlier waves visible. Allocate extra markers on demand.
    while (glyphs.length < visible.length) {
      const g = glyph(glyphs.length % 2, host);
      glyphs.push(g);
      scene.add(g.group);
    }
    glyphs.forEach((g, k) => {
      const item = visible[k];
      g.group.visible = !!item;
      if (!item) return g.hide();
      const { i, track, p, q } = item;
      const color = tones[track.side],
        active = i === index;
      const pos = p || q!;
      g.model.visible = !!p;
      g.measured.visible = !!q && view !== "統制";
      g.history.line.visible = g.actual.line.visible = false;
      g.ring.visible = g.drop.line.visible = active || trails;
      const { side } = track;
      if (g.group.userData.side !== side) {
        if (g.group.userData.side !== undefined || side !== k % 2) {
          for (const l of [g.actual.line, g.history.line, g.drop.line])
            l.material.color.set(color);
          g.ring.material.color.set(color);
          g.measured.material.color.set(color);
          g.model.traverse((obj) => {
            if (obj instanceof T.Mesh) {
              const m = obj.material;
              if (m.emissiveIntensity === 0.35) {
                m.color.set(color);
                m.emissive.set(color);
              }
              if (m.blending === T.AdditiveBlending) m.color.set(color);
            }
          });
        }
        g.group.userData.side = side;
      }
      if (p) {
        const n = Math.min(
          track.points.length - 2,
          Math.max(0, Math.floor((time - track.start) * hz)),
        );
        g.model.position.set(...p);
        const dir = new T.Vector3(...track.points[n + 1])
          .sub(new T.Vector3(...track.points[n]))
          .normalize();
        g.model.quaternion.setFromUnitVectors(up, dir);
        sizeCraft(g.model, camera, h, active, !!follow, 1.4);
        // The last grid sample may lie past a fractional contact time.
        // Only draw complete past segments and the current partial segment.
        if (trails) {
          g.actual.put([...track.points.slice(0, n + 1), p], active);
        }
      }
      if (q && view !== "統制") {
        g.measured.position.set(...q);
        g.measured.scale.setScalar(
          Math.min(1, 8 * worldPerPixel(g.measured.position, camera, h)),
        );
        if (trails) {
          const path: Point[] = [];
          let last = -1;
          for (let j = 0; j <= t; j++) {
            const v = (
              view === "発信" ? run.frames[j].source : run.frames[j].receiver
            )[i];
            if (!v?.point) {
              path.length = 0;
              continue;
            }
            if (last !== v.rev) {
              path.push(v.point);
              last = v.rev;
            }
          }
          g.history.put(path);
        }
      }
      if (g.ring.visible) {
        g.ring.position.set(pos[0], 0.12, pos[2]);
        g.ring.scale.setScalar(
          Math.min(1, 10 * worldPerPixel(g.ring.position, camera, h)),
        );
        g.drop.put([pos, [pos[0], 0.16, pos[2]]]);
      }
      const ndc = new T.Vector3(...pos).project(camera);
      const x = w * (0.5 + ndc.x / 2),
        y = h * (0.5 - ndc.y / 2);
      if (
        (w < 460 && !active) ||
        ndc.z > 1 ||
        ndc.z < -1 ||
        x < 0 ||
        x > w ||
        y < 0 ||
        y > h ||
        (follow && active)
      )
        return g.hide();
      const left = T.MathUtils.clamp(x + (side ? 8 : -62), 4, w - 60);
      let top = y - 43;
      const near = (a: number) =>
        labels.some((l) => Math.abs(l.x - left) < 58 && Math.abs(l.y - a) < 27);
      if (top < 55 || near(top)) top = y + 23;
      if (near(top)) top -= 89;
      top = T.MathUtils.clamp(top, 55, h - (w < 576 ? 91 : 56));
      labels.push({ x: left, y: top });
      g.button.hidden = false;
      g.button.textContent = track.id;
      g.button.setAttribute(
        "aria-label",
        tr(`${track.id} を追跡対象にする`, `Select track ${track.id}`),
      );
      g.button.setAttribute("aria-pressed", String(active));
      g.button.style.setProperty("--tone", color);
      g.button.style.transform =
        "translate(" + Math.round(left) + "px," + Math.round(top) + "px)";
      g.button.onclick = () => data.select(i);
    });
    // Names are attached to the map, never to the flight telemetry. Keep
    // track buttons legible when labels meet during zoom, orbit or playback.
    const placed: { x: number; y: number; half: number }[] = [];
    names.forEach((el, i) => {
      el.hidden = true;
      if (!data.names) return;
      const { pos, dir } = places[i];
      const ndc = pos.clone().project(camera);
      const x = (w * (1 + ndc.x)) / 2,
        y = (h * (1 - ndc.y)) / 2;
      const half = locale === "en" ? (dir ? 28 : 47) : 18;
      const cx = x + dir * half;
      if (
        ndc.z < -1 ||
        ndc.z > 1 ||
        cx < half + 7 ||
        cx > w - half - 7 ||
        y < 56 ||
        y > h - (w < 470 ? 70 : 39) ||
        (cx > w - 73 && y > h - 190) ||
        (!dir && w < 470) ||
        labels.some(
          (l) =>
            Math.abs(l.x + 24 - cx) < 35 + half && Math.abs(l.y + 11 - y) < 24,
        ) ||
        placed.some(
          (p) =>
            Math.abs(p.x - cx) < p.half + half + 17 && Math.abs(p.y - y) < 18,
        )
      )
        return;
      placed.push({ x: cx, y, half });
      el.hidden = false;
      el.style.left = Math.round(x) + "px";
      el.style.top = Math.round(y) + "px";
    });
    const contacts =
      showActual && data.sides.every(Boolean)
        ? run.contacts.filter((c) => c.at <= time && time - c.at < 1.7)
        : [];
    pulses.forEach((ring, i) => {
      const contact = contacts[i];
      ring.visible = !!contact;
      if (!contact) return;
      const age = (time - contact.at) / 1.7;
      ring.position.set(...contact.point);
      ring.quaternion.copy(camera.quaternion);
      ring.scale.setScalar(1.55 + age * 3);
      ring.material.opacity = 1 - age;
    });
    gl.render(scene, camera);
    if (!canvas.dataset.map) {
      canvas.dataset.map = "japan";
      status("ready");
    }
  }
  function size() {
    w = host.clientWidth;
    h = host.clientHeight;
    if (!w || !h) return;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    gl.setSize(w, h, false);
    schedule();
  }
  const observer = new ResizeObserver(size);
  observer.observe(host);
  size();
  controls.addEventListener("change", schedule);
  controls.addEventListener("start", free);
  canvas.addEventListener("webglcontextlost", fail);
  return {
    zoom(amount: number) {
      camera.position
        .sub(controls.target)
        .multiplyScalar(amount)
        .add(controls.target);
      free();
      controls.update();
      schedule();
    },
    update(d: Data) {
      if (language() !== locale) localize();
      const switchChannel = data.view !== d.view;
      data = d;
      // Do not paint a previous channel's frame under a new role's HUD.
      if (switchChannel) {
        cancelAnimationFrame(raf);
        draw();
      } else schedule();
    },
    dispose() {
      disposed = true;
      controller.abort();
      cancelAnimationFrame(raf);
      controls.dispose();
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", fail);
      scene.traverse((item) => {
        if (item instanceof T.Line || item instanceof T.Mesh) {
          item.geometry.dispose();
          item.material.map?.dispose();
          item.material.dispose();
        }
      });
      gl.dispose();
      gl.forceContextLoss();
      host.replaceChildren();
    },
  };
}
function FlatMap() {
  const map = useMap();
  const [failed, setFailed] = useState(false);
  return (
    <div className="lf-flat">
      {failed ? (
        <span>
          {tr(
            "日本地図を読み込めませんでした。",
            "Could not load the map of Japan.",
          )}
        </span>
      ) : (
        <JapanMap
          {...map}
          side={tr("平面図", "Flat map")}
          standalone
          onMapError={() => setFailed(true)}
        >
          {null}
        </JapanMap>
      )}
    </div>
  );
}
export function Field(props: Props) {
  const [channel, setView] = useState<View>("重ねる");
  const view = props.lockedView ?? channel;
  const [camera, angle] = useState<Camera>("斜め"),
    [reset, recenter] = useState(0);
  const [trails, show] = useState(true),
    [raised, raise] = useState(true),
    [names, showNames] = useState(true);
  const [state, status] = useState<"loading" | "ready" | "webgl" | "map">(
    "loading",
  );
  const error = state === "webgl" || state === "map";
  const host = useRef<HTMLDivElement>(null);
  const data: Data = { ...props, view, camera, trails, names, raised, reset };
  const ref = useRef<ReturnType<typeof mount> | null>(null);
  useEffect(() => {
    if (!host.current || error) return;
    try {
      ref.current = mount(host.current, data, () => angle("自由"), status);
    } catch {
      status("webgl");
    }
    return () => {
      ref.current?.dispose();
      ref.current = null;
    };
  }, [error]);
  useLayoutEffect(() => {
    ref.current?.update(data);
  });
  function preset(mode: Camera) {
    angle(mode);
    recenter((n) => n + 1);
  }
  const { run, time, index } = props;
  const fin = Math.min(Math.floor(time), run.frames.length - 1);
  const selected = run.tracks[index];
  const frame = run.frames[fin];
  const focus =
    view === "受信"
      ? frame.receiver[index]?.point
      : view === "発信"
        ? frame.source[index]?.point
        : position(selected, time);
  const events = showsMotion(view)
    ? run.contacts.filter((c) => time >= c.at && time < c.at + 1.7)
    : [];
  return (
    <div
      className="lf-world"
      onKeyDown={(e) => {
        if (
          error ||
          e.altKey ||
          e.metaKey ||
          e.ctrlKey ||
          e.nativeEvent.isComposing ||
          e.repeat
        )
          return;
        const mode = presets.find(([, key]) => key === e.key.toUpperCase());
        if (mode) {
          e.preventDefault();
          preset(mode[0]);
        }
      }}
    >
      <div
        ref={host}
        className="lf-canvas"
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest(".lf-marker")) preset("追従");
        }}
      />
      {state === "loading" && (
        <div className="lf-cover" role="status">
          {tr("日本地図を読み込み中…", "Loading Japan…")}
        </div>
      )}
      {error ? (
        <>
          <FlatMap />
          <div className="lf-cover lf-error" role="alert">
            {state === "map"
              ? tr(
                  "3D地図を読み込めませんでした。",
                  "Could not load the 3D map.",
                )
              : tr("3DにはWebGL 2が必要です。", "3D requires WebGL 2.")}
            <button
              onClick={() => {
                angle("斜め");
                status("loading");
              }}
            >
              {tr("再試行", "Retry")}
            </button>
          </div>
        </>
      ) : (
        <>
          {!props.lockedView && (
            <div className="lf-hud">
              <Glyph name="layers" size={15} />
              {(["統制", "発信", "受信", "重ねる"] as const).map((k) => (
                <button
                  key={k}
                  aria-pressed={view === k}
                  onClick={() => setView(k)}
                >
                  {tr(k, viewLabels[k])}
                </button>
              ))}
            </div>
          )}
          <div className="lf-hud lf-camera">
            {presets.map(([k, key, english, label]) => (
              <button
                key={k}
                aria-keyshortcuts={key}
                title={label() + " (" + key + ")"}
                aria-pressed={camera === k}
                onClick={() => preset(k)}
              >
                {tr(k, english)}
              </button>
            ))}
            <button onClick={() => showNames(!names)} aria-pressed={names}>
              {tr("地名", "Names")}
            </button>
            <button
              onClick={() => raise(!raised)}
              aria-pressed={raised}
              title={
                raised
                  ? tr("地図の起伏を平らにする", "Flatten terrain")
                  : tr("地図の起伏を表示", "Show terrain relief")
              }
            >
              {tr("起伏", "Relief")}
            </button>
            <button onClick={() => show(!trails)} aria-pressed={trails}>
              {tr("軌跡", "Trails")}
            </button>
          </div>
          <div className="map-tools">
            <button
              className="lf-north"
              title={tr(
                "北を上に日本列島を表示 (N)",
                "Show Japan with north up (N)",
              )}
              aria-label={tr(
                "北を上に日本列島を表示",
                "Show Japan with north up",
              )}
              onClick={() => preset("俯瞰")}
            >
              <svg
                viewBox="0 0 24 24"
                width="24"
                height="24"
                aria-hidden="true"
              >
                <path fill="#c2d6e3" d="M12 1 19 21 12 17 5 21Z" />
                <path fill="#648198" d="M12 1 19 21 12 17Z" />
              </svg>
              <span>N</span>
            </button>
            <button
              aria-label={
                props.full
                  ? tr("パネルを表示", "Show panels")
                  : tr("表示領域を拡大", "Expand map")
              }
              title={tr("パネルの表示切替", "Toggle panels")}
              onClick={props.maximize}
            >
              <Glyph name={props.full ? "shrink" : "expand"} />
            </button>
            <button
              aria-label={tr("演習空間を拡大", "Zoom in on exercise")}
              title={tr("拡大", "Zoom in")}
              onClick={() => ref.current?.zoom(0.79)}
            >
              <Glyph name="plus" />
            </button>
            <button
              aria-label={tr("演習空間を縮小", "Zoom out of exercise")}
              title={tr("縮小", "Zoom out")}
              onClick={() => ref.current?.zoom(1.27)}
            >
              <Glyph name="minus" />
            </button>
            <button
              aria-label={tr("演習空間の視点を戻す", "Reset exercise view")}
              title={tr("視点を戻す", "Reset view")}
              onClick={() => preset("斜め")}
            >
              <Glyph name="rotate" />
            </button>
          </div>
          <div className="lf-scale">
            {camera === "追従" && (!focus || !props.sides[selected.side]) ? (
              tr("対象の表示がないため広域表示", "Wide view · track hidden")
            ) : view === "重ねる" ? (
              <>
                <i className="solid-stroke" />
                {tr("統制軌跡", "Flight path")}{" "}
                <Glyph name="diamond" size={11} /> {tr("受信位置", "Received")}
              </>
            ) : view === "統制" ? (
              tr("模擬航跡　模型は拡大表示", "Simulated · enlarged models")
            ) : (
              tr("破線は報告の更新順", "Dashes show report order")
            )}
          </div>
          {props.sides.every(Boolean) && events.length > 0 && (
            <div className="lf-hit">
              {tr("模擬接触　", "Simulated contact ")}
              {events.at(-1)!.ids.join(tr(" ／ ", " / "))}
            </div>
          )}
        </>
      )}
      <div className="view-id">
        <Glyph name="map" size={12} />
        {tr("日本列島", "Japan")}
        <span>
          {tr("出典　", "Adapted from ")}
          <a
            href="https://maps.gsi.go.jp/development/ichiran.html"
            target="_blank"
            rel="noreferrer"
            title={tr(
              "国土地理院「白地図」「陰影起伏図」を加工",
              "Adapted from GSI Japan blank and hillshade maps",
            )}
          >
            {tr("国土地理院", "GSI Japan")}
          </a>
          {!error && (
            <>
              {" "}
              ·{" "}
              <a
                href="https://doi.org/10.25921/fd45-gt74"
                target="_blank"
                rel="noreferrer"
                title="NOAA ETOPO 2022"
              >
                ETOPO
              </a>{" "}
              ·{" "}
              <a
                href="https://www.naturalearthdata.com/"
                target="_blank"
                rel="noreferrer"
                title="Natural Earth"
              >
                Natural Earth
              </a>
            </>
          )}{" "}
          {tr("を加工", "")}
        </span>
      </div>
    </div>
  );
}
