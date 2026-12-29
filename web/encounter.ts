import type { Motion, Point, Track } from "./experiment";

// Storyboard for the three 20 s rounds. Coordinates, time and the contact
// radius are illustrative. There is no map projection, sensor or vehicle model.
// Each actor follows an independent cubic arc plus an oscillating offset.
// Confirmation merely includes the second actor from this fixed storyboard.
const hz = 20; // shared Track format, see experiment.ts
const radius = 1;
type Arc = [Point, Point, Point, Point];
const scenes: [Arc, Arc][] = [
  [
    [
      [-24, 1, -10],
      [-13, 24, -12],
      [4, 20, 3],
      [17, 1, 2],
    ],
    [
      [24, 1, 8],
      [14, 14, 5],
      [1, 17, -4],
      [-10, 1, -8],
    ],
  ],
  [
    [
      [-20, 1, 11],
      [-14, 13, 9],
      [-1, 18, -2],
      [15, 1, -8],
    ],
    [
      [14, 1, -9],
      [10, 10, -8],
      [1, 14, -4],
      [-12, 1, 4],
    ],
  ],
  [
    [
      [20, 1, -12],
      [17, 23, 5],
      [1, 16, 3],
      [-13, 1, 8],
    ],
    [
      [-19, 1, 10],
      [-12, 14, 9],
      [2, 11, 4],
      [11, 1, 1],
    ],
  ],
];

// Smooth periodic drive in [-1, 1]. Use polynomial arithmetic throughout so
// replay does not depend on browser-specific trigonometric approximations.
function wave(cycles: number) {
  const u = Math.abs(2 * (cycles - Math.floor(cycles)) - 1);
  return 2 * u * u * (3 - 2 * u) - 1;
}

// One explicit midpoint step of a driven, damped nonlinear spring. Its only
// input is an artificial wave in local time, never another actor's motion.
// Exported for integration-error checks at finer step sizes.
export function driftStep(
  z: number,
  v: number,
  time: number,
  phase: number,
  dt: number,
): [number, number] {
  const acceleration = (x: number, speed: number, t: number) =>
    0.12 * wave(t / 4 + phase) +
    0.035 * wave(t / 7 + 2 * phase) -
    1.2 * speed -
    x * (3 + 40 * x * x);
  const midZ = z + (v * dt) / 2;
  const midV = v + (acceleration(z, v, time) * dt) / 2;
  return [z + dt * midV, v + dt * acceleration(midZ, midV, time + dt / 2)];
}

function actor(
  pair: number,
  side: 0 | 1,
  seed: number,
  active: boolean,
): Track {
  const start = pair * 20 + side * 8;
  const duration = active ? (side ? 10 : 17) : 0;
  // Cosmetic variation is local to an actor. Suppressing one actor never
  // changes any other curve or subsequent round.
  let state = (seed + 101 * (2 * pair + side)) >>> 0;
  const [a, b, c, d] = scenes[pair][side].map((point) =>
    point.map((v) => {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      return v + (state / 4294967296 - 0.5) * 0.18;
    }),
  );
  const points: Point[] = [];
  const phase = state / 4294967296;
  let shift = 0,
    rate = 0;
  for (let k = 0; k <= duration * hz; k++) {
    const t = duration ? k / (duration * hz) : 0;
    const s = 1 - t;
    points.push(
      a.map(
        (v, i) =>
          s * s * s * v +
          3 * s * s * t * b[i] +
          3 * s * t * t * c[i] +
          t * t * t * d[i],
      ) as Point,
    );
    if (k > 0) {
      [shift, rate] = driftStep(shift, rate, (k - 1) / hz, phase, 1 / hz);
      points[k][2] += shift;
    }
  }
  return {
    id: (side ? "B" : "A") + "-" + String(pair + 1).padStart(2, "0"),
    pair,
    side,
    points,
    start,
    end: start + duration,
    contact: false,
  };
}

const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Point, b: Point): Point => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];

// Work on exactly the same piecewise linear segments as the renderer.
// The minimum and first entry can both fall strictly between samples.
type Minimum = { at: number; distance: number };
function scan(
  a: Track,
  b: Track,
  firstEntry: boolean,
): (Minimum & { point?: Point }) | null {
  const start = Math.max(a.start, b.start);
  const ticks = (Math.min(a.end, b.end) - start) * hz;
  let best: Minimum | null = null;
  for (let i = 0; i < ticks; i++) {
    const j = (start - a.start) * hz + i;
    const k = (start - b.start) * hz + i;
    const p = sub(a.points[j], b.points[k]);
    const v = sub(sub(a.points[j + 1], b.points[k + 1]), p);
    const vv = dot(v, v),
      pv = dot(p, v),
      pp = dot(p, p);
    const limit = Math.min(1, ticks - i);
    const u = vv ? Math.max(0, Math.min(limit, -pv / vv)) : 0;
    const sq = pp + u * (2 * pv + u * vv);
    if (firstEntry) {
      if (sq > radius * radius) continue;
      const gap = pp - radius * radius;
      const root =
        gap <= 0 ? 0 : gap / (-pv + Math.sqrt(Math.max(0, pv * pv - vv * gap)));
      const point = a.points[j].map((x, dim) => {
        const y = b.points[k][dim];
        return (
          (x +
            y +
            root * (a.points[j + 1][dim] - x + b.points[k + 1][dim] - y)) /
          2
        );
      }) as Point;
      return { at: start + (i + root) / hz, point, distance: radius };
    }
    const distance = Math.sqrt(Math.max(0, sq));
    if (!best || distance < best.distance)
      best = { at: start + (i + u) / hz, distance };
  }
  return best;
}

export function encounter(
  seed: number,
  choices: readonly ("confirm" | "hold" | "skip")[],
): Motion {
  const result: Motion = { tracks: [], contacts: [] };
  for (let pair = 0; pair < scenes.length; pair++) {
    const a = actor(pair, 0, seed, true);
    const b = actor(pair, 1, seed, choices[pair] === "confirm");
    result.tracks.push(a, b);
    const hit = scan(a, b, true);
    if (!hit?.point) continue;
    result.contacts.push({
      pair,
      at: hit.at,
      point: hit.point,
      ids: [a.id, b.id],
    });
    for (const track of [a, b]) {
      track.end = hit.at;
      track.contact = true;
      // Preserve the enclosing segment for position() up to the exact stop.
      track.points.length = Math.ceil((hit.at - track.start) * hz) + 1;
    }
  }
  return result;
}

export function closest(m: Motion, pair: number): Minimum | null {
  const a = m.tracks[pair * 2],
    b = m.tracks[pair * 2 + 1];
  return a && b && a.pair === pair && b.pair === pair
    ? scan(a, b, false)
    : null;
}
