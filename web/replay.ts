import type { Frame, Msg } from "./chart";

export type Layer = "control" | "source" | "receiver";
export type Point = [number, number, number];
export type Pose = {
  id: string;
  rev: number;
  zone: string;
  reportedAt: number | null;
  inconsistent: boolean;
  lon: number;
  lat: number;
  height: number;
  trail: Point[];
};

// Diagram anchors, shared with the v0.2 chart. Neither position nor height
// occurs on the wire. The third value is visual relief, in scene units.
const zones: Record<string, [number, number]> = {
  A: [130.8, 40.9],
  B: [150.3, 40.5],
  C: [129.8, 28.4],
  D: [150.2, 29.8],
};
export function anchor(id: string, zone: string): Point {
  const [lon, lat] = zones[zone];
  const [x, y, h] =
    id === "T-07"
      ? [0, 0, 0.108]
      : id === "T-12"
        ? [1.1, 0.65, 0.077]
        : [-0.6, -0.65, 0.046];
  return [lon + x, lat + y, h];
}

// Hand-authored visual keyframes, not trajectories computed from the reports.
// Never interpolate the observer views. The control track is separate artwork.
// The clock is shared, including when scrubbing backwards through retirement.
type Key = [number, ...Point];
const curves: Record<string, Key[]> = {
  "T-07": [
    [10, 126, 39.4, 0.006],
    [10.8, 130.8, 40.9, 0.065],
    [12, 140.3, 42.6, 0.135],
    [13, 148.1, 40.9, 0.097],
    [14, 154, 37.1, 0.005],
  ],
  "T-12": [
    [0, 125.1, 42.8, 0.006],
    [4, 142, 42, 0.095],
    [6, 150, 39, 0.114],
    [10, 144, 33, 0.107],
    [13, 135.5, 30.2, 0.075],
    [17, 129.8, 28.3, 0.036],
    [20, 125, 26, 0.005],
  ],
  "T-23": [
    [1, 154.5, 44, 0.006],
    [4, 146, 38, 0.045],
    [8, 134, 32, 0.074],
    [11, 135.7, 29.6, 0.076],
    [14, 143.4, 28.2, 0.061],
    [17, 149, 28.4, 0.034],
    [20, 152.7, 30, 0.005],
  ],
};
export function artwork(id: string, time: number): Point {
  const keys = curves[id];
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1][0] < time) i++;
  const a = keys[i],
    b = keys[i + 1],
    prev = keys[Math.max(0, i - 1)],
    next = keys[Math.min(keys.length - 1, i + 2)];
  const d = b[0] - a[0],
    u = Math.max(0, Math.min(1, (time - a[0]) / d));
  function sample(j: number) {
    const m = ((b[j] - prev[j]) * d) / (b[0] - prev[0]);
    const n = ((next[j] - a[j]) * d) / (next[0] - a[0]);
    return (
      a[j] +
      u *
        (m +
          u * (3 * (b[j] - a[j]) - 2 * m - n + u * (2 * (a[j] - b[j]) + m + n)))
    );
  }
  return [sample(1), sample(2), sample(3)];
}
// Keep the last retirement as evidence, but never join a new trail to it.
// Within a single tick every accepted update is recorded in delivery order.
function historyAt(frames: Frame[], tick: number, observer: boolean) {
  const adopted = new Map<string, Msg[]>();
  for (let i = 0; i <= tick; i++) {
    const f = frames[i];
    const reports = observer ? f.delivered : f.emitted;
    reports.forEach((m, index) => {
      if (observer && f.decisions[index] !== "apply") return;
      if (m.zone === null) {
        adopted.set(m.id, [m]);
        return;
      }
      const previous = adopted.get(m.id) ?? [];
      if (previous.at(-1)?.zone === null) previous.length = 0;
      if (previous.at(-1)?.rev !== m.rev || previous.at(-1)?.zone !== m.zone)
        previous.push(m);
      adopted.set(m.id, previous);
    });
  }
  return adopted;
}

function conflicts(value: Frame["state"][string] | undefined, latest?: Msg) {
  return value?.rev !== latest?.rev || value?.zone !== latest?.zone;
}

// An external receiver can contradict its own decisions even while returning
// a well-formed frame. Report the discrepancy even if the state omits an ID.
export function inconsistentIds(frames: Frame[], tick: number) {
  const frame = frames[tick];
  if (!frame) return [];
  const history = historyAt(frames, tick, true);
  return [...new Set([...Object.keys(frame.state), ...history.keys()])].filter(
    (id) => conflicts(frame.state[id], history.get(id)?.at(-1)),
  );
}

export function snapshot(
  frames: Frame[],
  time: number,
  layer: Layer,
  liveFraction = 0,
): Pose[] {
  if (!Number.isFinite(time) || time < 0 || !frames.length) return [];
  const t = Math.min(time, frames.length - 1);
  const frame = frames[Math.floor(t)];
  if (!frame) return [];
  const observer = layer === "receiver";
  const state = observer ? frame.state : frame.source;
  const adopted = historyAt(frames, frame.tick, observer);
  const out: Pose[] = [];
  for (const [id, { zone, rev }] of Object.entries(state)) {
    if (
      !zone ||
      !Object.hasOwn(zones, zone) ||
      (layer === "control" && !Object.hasOwn(curves, id))
    )
      continue;
    const records = adopted.get(id);
    const latest = records?.at(-1);
    const inconsistent = conflicts({ zone, rev }, latest);
    const trail: Point[] = [];
    if (layer === "control") {
      const begin = curves[id][0][0];
      const visual = t + Math.min(0.999, Math.max(0, liveFraction));
      for (let step = 0; step / 12 < visual - begin; step++)
        trail.push(artwork(id, begin + step / 12));
      trail.push(artwork(id, visual));
    } else if (inconsistent || !records) {
      // Show the actual state, without fabricating a link or an emission time.
      trail.push(anchor(id, zone));
    } else {
      for (const m of records) trail.push(anchor(id, m.zone!));
    }
    const [lon, lat, height] = trail[trail.length - 1];
    out.push({
      id,
      zone,
      rev,
      reportedAt: inconsistent ? null : (latest?.sent ?? null),
      inconsistent,
      lon,
      lat,
      height,
      trail,
    });
  }
  return out;
}
