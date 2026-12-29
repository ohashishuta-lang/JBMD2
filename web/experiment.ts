import { tr } from "./i18n.ts";

// Non-geographic exercise. Display units have no conversion to metres, map
// coordinates or equipment. Each pair has independent, unguided initial motion.
export type Config = {
  pattern: "cross" | "offset" | "swarm";
  duration: 30 | 60 | 120 | 300;
  gravity: 80 | 100 | 120;
  seed: number;
  interval: 1 | 2 | 4;
  delay: number;
  jitter: number;
  loss: number;
  duplicate: number;
  policy: "strict" | "last";
};
export const defaults: Config = {
  pattern: "swarm",
  duration: 60,
  gravity: 100,
  seed: 247,
  interval: 2,
  delay: 0,
  jitter: 1,
  loss: 1,
  duplicate: 15,
  policy: "strict",
};
export const scenes = {
  get cross() {
    return tr("交差", "Crossing");
  },
  get offset() {
    return tr("すれ違い", "Near miss");
  },
  get swarm() {
    return tr("複数編隊", "Formations");
  },
};
export const presets: [string, Config][] = [
  ["複数編隊の通信比較", defaults],
  [
    "単独の交差",
    {
      ...defaults,
      pattern: "cross",
      duration: 30,
      interval: 1,
      delay: 0,
      jitter: 0,
      loss: 0,
      duplicate: 0,
    },
  ],
  [
    "すれ違いの観察",
    {
      ...defaults,
      pattern: "offset",
      duration: 30,
      gravity: 120,
      delay: 1,
      jitter: 0,
      loss: 0,
      duplicate: 0,
    },
  ],
  ["通信の大幅な遅れ", { ...defaults, delay: 2, jitter: 3, loss: 12 }],
  [
    "旧版の混入",
    {
      ...defaults,
      interval: 1,
      delay: 1,
      jitter: 6,
      duplicate: 50,
      policy: "last",
      loss: 0,
    },
  ],
];
export type Scenario = { name: string; config: Config };

// The Japanese preset names are part of saved v1 scenarios. Only translate
// names supplied by the editor itself, never names from user files.
export function presetTitle(index: number) {
  return tr(
    presets[index][0],
    [
      "Formation reports",
      "Single crossing",
      "Near miss",
      "Long delays",
      "Stale reports",
    ][index],
  );
}
export function validate(input: unknown): Config {
  const invalid = () => {
    throw Error(
      tr(
        "演習条件に不足、範囲外の値、または未対応の項目があります。",
        "Check the settings for missing, out-of-range or unsupported values.",
      ),
    );
  };
  if (!input || typeof input !== "object") return invalid();
  const c = input as Config;
  if (
    Object.keys(c).length !== Object.keys(defaults).length ||
    !Object.keys(defaults).every((k) => Object.hasOwn(c, k))
  )
    return invalid();
  if (
    !["cross", "offset", "swarm"].includes(c.pattern) ||
    ![30, 60, 120, 300].includes(c.duration) ||
    ![80, 100, 120].includes(c.gravity) ||
    ![1, 2, 4].includes(c.interval) ||
    !["strict", "last"].includes(c.policy)
  )
    return invalid();
  for (const [v, a, b] of [
    [c.seed, 1, 999999],
    [c.delay, 0, 8],
    [c.jitter, 0, 6],
    [c.loss, 0, 80],
    [c.duplicate, 0, 50],
  ])
    if (!Number.isInteger(v) || v < a || v > b) return invalid();
  return { ...c };
}
export function scenario(input: unknown): Scenario {
  const s = input as Scenario;
  if (
    !s ||
    typeof s.name !== "string" ||
    !s.name.trim() ||
    s.name.length > 40 ||
    /[\x00-\x1f\x7f]/.test(s.name) ||
    Object.keys(s).length !== 2
  )
    throw Error(
      tr(
        "演習名には1～40文字を指定してください。",
        "Enter an exercise name of 1 to 40 characters.",
      ),
    );
  return { name: s.name.trim(), config: validate(s.config) };
}
export type Point = [number, number, number];
export type Track = {
  id: string;
  side: 0 | 1;
  start: number;
  end: number;
  points: Point[];
  contact: boolean;
  pair: number;
};
export type Contact = { at: number; pair: number; point: Point; ids: string[] };
export type Motion = { tracks: Track[]; contacts: Contact[] };
export type Packet = {
  index: number;
  rev: number;
  sent: number;
  point: Point | null;
};
export type Delivery = Packet & {
  at: number;
  decision: "apply" | "stale" | "duplicate";
  older: boolean;
};
type Values = (Packet | undefined)[];
export type Frame = { source: Values; receiver: Values };
export type Stats = {
  gap: number;
  stale: number;
  dropped: number;
  overwrites: number;
  late: number;
};
export type Stream = {
  frames: Frame[];
  reports: Packet[];
  arrivals: Delivery[];
  metrics: Stats;
};
export const hz = 20;
const step = 1 / hz;
export const stopAt = (t: number, end: number) => Math.max(0, Math.min(t, end));
function random(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(1664525, x) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}
export function position(track: Track, t: number): Point | null {
  if (t < track.start || t >= track.end) return null;
  const f = (t - track.start) * hz;
  const i = Math.min(Math.floor(f), track.points.length - 1);
  const a = track.points[i],
    b = track.points[i + 1] ?? a;
  return a.map((v, j) => v + (b[j] - v) * (f - i)) as Point;
}
export function motion(input: Config): Motion {
  const c = validate(input),
    roll = random(c.seed),
    tracks: Track[] = [],
    contacts: Contact[] = [];
  const lanes = c.pattern === "swarm" ? 3 : 1;
  const gravity = (0.34 * c.gravity) / 100;
  for (let wave = 0; wave < c.duration / 30; wave++)
    for (let lane = 0; lane < lanes; lane++) {
      const pair = wave * lanes + lane;
      const start = wave * 30 + (lanes === 1 ? 1 : lane * 3);
      const z = (lane - (lanes - 1) / 2) * 10 + (roll() - 0.5) * 2;
      const rise = 3.53 + roll() * 0.32;
      const offset = c.pattern === "offset" || (lanes === 3 && lane === 1);
      const speed = 2.39 + roll() * 0.19;
      const shift = (roll() - 0.5) * 0.65;
      const bodies = ([0, 1] as const).map((side) => {
        const sign = side ? -1 : 1;
        const track: Track = {
          id: (side ? "B" : "A") + "-" + String(pair + 1).padStart(2, "0"),
          side,
          pair,
          start,
          end: start,
          points: [[-sign * 23, 0.7, z + (offset ? sign * 2 : 0)]],
          contact: false,
        };
        tracks.push(track);
        return { track, v: [sign * speed, rise, shift] as Point };
      });
      // Integrate a pair in an abstract box using constant downwards acceleration.
      // No steering or state from the message channel enters the calculation.
      for (let k = 1; k <= hz * (c.duration - start); k++) {
        const at = start + k / hz;
        for (const { track, v } of bodies) {
          const [x, y, d] = track.points.at(-1)!;
          track.points.push([
            x + v[0] * step,
            Math.max(0, y + v[1] * step - (gravity * step * step) / 2),
            d + v[2] * step,
          ]);
          v[1] -= gravity * step;
          track.end = at;
        }
        const [a, b] = bodies.map(({ track }) => track.points.at(-1)!);
        if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= 1.0) {
          for (const { track } of bodies) track.contact = true;
          contacts.push({
            at,
            pair,
            point: a.map((v, i) => (v + b[i]) / 2) as Point,
            ids: bodies.map(({ track }) => track.id),
          });
          break;
        }
        if (a[1] === 0 || b[1] === 0 || Math.abs(a[0]) > 32) break;
      }
    }
  return { tracks, contacts: contacts.sort((a, b) => a.at - b.at) };
}
export function emit(m: Motion, interval: Config["interval"]) {
  const reports: Packet[] = [];
  m.tracks.forEach((track, index) => {
    let rev = 0;
    for (let t = track.start; t < track.end; t += interval)
      reports.push({ index, rev: ++rev, sent: t, point: position(track, t) });
    reports.push({
      index,
      rev: ++rev,
      sent: Math.ceil(track.end),
      point: null,
    });
  });
  return reports.sort((a, b) => a.sent - b.sent || a.index - b.index);
}
export function transmit(reports: Packet[], c: Config, iteration = 0): Stream {
  const rng = random(c.seed ^ Math.imul(iteration + 29, 0x9e3779b1));
  const delivery: Delivery[] = [],
    frames: Frame[] = [];
  const metrics: Stats = {
    gap: 0,
    stale: 0,
    dropped: 0,
    overwrites: 0,
    late: 0,
  };
  for (const packet of reports) {
    // Always draw all four values, including for dropped reports.
    const lose = rng() * 100 < c.loss,
      extra = rng() * 100 < c.duplicate;
    const lag = Math.floor(rng() * (c.jitter + 1)),
      repeat = 1 + Math.floor(rng() * 3);
    if (lose) {
      metrics.dropped++;
      continue;
    }
    for (const n of extra ? [0, repeat] : [0]) {
      const at = packet.sent + c.delay + lag + n;
      if (at > c.duration) {
        metrics.late++;
        continue;
      }
      delivery.push({ ...packet, at, decision: "apply", older: false });
    }
  }
  delivery.sort((a, b) => a.at - b.at || a.sent - b.sent || a.index - b.index);
  const source: Values = [],
    receiver: Values = [];
  let i = 0,
    j = 0;
  for (let t = 0; t <= c.duration; t++) {
    while (reports[i]?.sent === t) {
      const p = reports[i++];
      source[p.index] = p;
    }
    while (delivery[j]?.at === t) {
      const p = delivery[j++],
        current = receiver[p.index];
      p.older = !!current && current.rev > p.rev;
      if (current?.rev === p.rev) p.decision = "duplicate";
      else if (p.older && c.policy === "strict") {
        p.decision = "stale";
        metrics.stale++;
      } else {
        if (p.older) metrics.overwrites++;
        receiver[p.index] = p;
      }
    }
    if (t < c.duration && source.some((p, k) => p?.rev !== receiver[k]?.rev))
      metrics.gap++;
    frames.push({ source: source.slice(), receiver: receiver.slice() });
  }
  return { frames, reports, arrivals: delivery, metrics };
}
export function simulate(config: Config) {
  const c = validate(config);
  const m = motion(c);
  return { ...m, ...transmit(emit(m, c.interval), c) };
}
export type Run = ReturnType<typeof simulate>;
export function repeated(input: Config, n: number) {
  if (![10, 50, 100].includes(n))
    throw Error(
      tr(
        "試行数は10、50、100回から選択してください。",
        "Choose 10, 50 or 100 trials.",
      ),
    );
  const c = validate(input),
    m = motion(c),
    reports = emit(m, c.interval);
  const base = { ...c, delay: 0, jitter: 0, loss: 0, duplicate: 0 };
  const reference = transmit(reports, base).metrics;
  const results = Array.from(
    { length: n },
    (_, i) => transmit(reports, c, i).metrics,
  );
  const gaps = results.map((r) => r.gap).sort((a, b) => a - b);
  return {
    schema: "jbmd-lab-comparison/1",
    config: c,
    n,
    reference,
    results,
    mean: gaps.reduce((a, b) => a + b, 0) / n,
    p95: gaps[Math.ceil(n * 0.95) - 1],
    min: gaps[0],
    max: gaps[n - 1],
    contacts: m.contacts.length,
    excluded: 0,
  };
}
export function saveRun(s: Scenario, time: number) {
  if (!Number.isFinite(time))
    throw Error(tr("記録時刻が不正です。", "Invalid playback time."));
  const cfg = scenario(s);
  const r = simulate(cfg.config);
  return {
    schema: "jbmd-lab-replay/1",
    ...cfg,
    time: stopAt(time, cfg.config.duration),
    contacts: r.contacts,
    reports: r.reports,
    arrivals: r.arrivals,
    metrics: r.metrics,
  };
}
function ordered(value: unknown) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
export function restoreRecord(raw: string) {
  if (raw.length > 2_000_000)
    throw Error(tr("ファイルが大きすぎます。", "The file is too large."));
  const obj = JSON.parse(raw);
  if (obj?.schema === "jbmd-lab-scenario/1" && Object.keys(obj).length === 3)
    return { ...scenario({ name: obj.name, config: obj.config }), time: 0 };
  if (obj?.schema !== "jbmd-lab-replay/1" || !Number.isFinite(obj.time))
    throw Error(
      tr(
        "対応する演習ファイルを選んでください。",
        "Choose a compatible exercise file.",
      ),
    );
  const s = scenario({ name: obj.name, config: obj.config });
  if (ordered(saveRun(s, obj.time)) !== ordered(obj))
    throw Error(
      tr(
        "再計算した結果と記録が一致しません。",
        "The replay does not match the recalculated results.",
      ),
    );
  return { ...s, time: obj.time as number };
}
