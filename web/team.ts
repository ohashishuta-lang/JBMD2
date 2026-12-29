// Separate, offline decision exercise. Times are checkpoints on a synthetic
// clock. The only branches are inclusion/exclusion of pre-authored actors.
import { tr } from "./i18n.ts";
import {
  defaults,
  emit,
  transmit,
  type Config,
  type Run,
  type Packet,
} from "./experiment.ts";
import { encounter, closest } from "./encounter.ts";
export const profiles = {
  standard: {
    get label() {
      return tr("標準", "Standard");
    },
    delay: 0,
    jitter: 2,
    loss: 8,
    duplicate: 15,
  },
  slow: {
    get label() {
      return tr("遅延・欠落", "Delay & loss");
    },
    delay: 1,
    jitter: 4,
    loss: 25,
    duplicate: 15,
  },
  clear: {
    get label() {
      return tr("遅延なし", "No delay");
    },
    delay: 0,
    jitter: 0,
    loss: 0,
    duplicate: 0,
  },
};
export type Profile = keyof typeof profiles;
export type Role = "receive" | "review";
export type Action = "relay" | "query" | "defer" | "approve" | "hold";
export const labels: Record<Action, string> = {
  get relay() {
    return tr("受信版を送る", "Forward report");
  },
  get query() {
    return tr("最新版を照会", "Request update");
  },
  get defer() {
    return tr("報告を保留", "Withhold report");
  },
  get approve() {
    return tr("確認して進める", "Confirm and proceed");
  },
  get hold() {
    return tr("見送る", "Hold");
  },
};
export const eventLabels = {
  get delay() {
    return tr("照会遅延", "Delayed reply");
  },
  get outage() {
    return tr("照会停止", "No reply");
  },
  get blackout() {
    return tr("通常回線の遮断", "Main channel offline");
  },
};
export type Injection = {
  round: number;
  kind: keyof typeof eventLabels;
  step: number;
};
export type Options = {
  profile: Profile;
  seed: number;
  events?: Injection[];
  legacy?: boolean;
};
export type Reply = {
  status: "on_time" | "late" | "failed";
  wait: number | null;
  at: number | null;
};
// Toy percentages, independent of ordinary transmissions. The same draw is
// reused across profiles. An instructor override affects this round only.
export const queryRates = {
  clear: { onTime: 100, fail: 0 },
  standard: { onTime: 75, fail: 8 },
  slow: { onTime: 45, fail: 25 },
};
function lookup(o: Options, i: number, t: number): Reply {
  if (o.legacy) return { status: "on_time", wait: 0, at: t };
  const { onTime, fail } = queryRates[o.profile];
  const kind = o.events?.find((e) => e.round === i)?.kind;
  let x = o.seed ^ Math.imul(i + 1, 0x9e3779b1);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  const roll = ((x ^ (x >>> 16)) >>> 0) % 100;
  if (kind === "outage" || (kind !== "delay" && roll >= 100 - fail))
    return { status: "failed", wait: null, at: null };
  const wait = kind === "delay" ? 3 : roll < onTime ? 1 : 2 + (roll % 3);
  return { status: wait === 1 ? "on_time" : "late", wait, at: t + wait };
}
export type Session = Options & { actions: Action[] };
export const initial: Session = { profile: "standard", seed: 247, actions: [] };
export const roleNames = {
  get receive() {
    return tr("受信席", "Receiving desk");
  },
  get review() {
    return tr("確認席", "Decision desk");
  },
};
export const clock = [6, 7, 26, 27, 46, 47, 60];
export const roleAt = (n: number): Role => (n % 2 === 0 ? "receive" : "review");
function checkEvents(s: Session) {
  const events = s.events === undefined ? [] : s.events;
  const invalid = () => {
    throw Error(
      tr(
        "教官イベントの場面・種類・追加時点を確認してください。",
        "Check the round, type and timing of each instructor event.",
      ),
    );
  };
  if (
    !Array.isArray(events) ||
    events.length > 3 ||
    (s.legacy && events.length)
  )
    invalid();
  let prev = -1;
  for (const e of events) {
    if (
      !e ||
      typeof e !== "object" ||
      Object.keys(e).length !== 3 ||
      !Number.isInteger(e.round) ||
      e.round <= prev ||
      e.round > 2 ||
      typeof e.kind !== "string" ||
      !Object.hasOwn(eventLabels, e.kind) ||
      !Number.isInteger(e.step) ||
      e.step < 0 ||
      e.step > s.actions.length ||
      e.step > 2 * e.round ||
      (e.kind === "blackout" && e.step !== 0 && e.step === 2 * e.round)
    )
      invalid();
    prev = e.round;
  }
}
// Once the receiver has acted the entire round is sealed. An interruption
// of the normal channel must be scheduled before that round's first display.
export function inject(
  s: Session,
  round: number,
  kind: Injection["kind"] | null,
): Session {
  const step = s.actions.length;
  const previous = s.events?.find((e) => e.round === round);
  if (
    s.legacy ||
    !Number.isInteger(round) ||
    round < 0 ||
    round > 2 ||
    step > round * 2 ||
    (step === round * 2 &&
      (kind === "blackout" || previous?.kind === "blackout"))
  )
    throw Error(
      tr(
        "この場面の受信済みの報告は変更できません。",
        "Reports already received in this round cannot be changed.",
      ),
    );
  const events = (s.events ?? []).filter((e) => e.round !== round);
  if (kind !== null) events.push({ round, kind, step });
  events.sort((a, b) => a.round - b.round);
  const next = { ...s, events };
  evaluate(next);
  return next;
}
export function restart(s: Session, round = 0): Session {
  if (
    !Number.isInteger(round) ||
    round < 0 ||
    round > 2 ||
    round * 2 > s.actions.length
  )
    throw Error(
      tr("開始場面を確認してください。", "Choose a valid starting round."),
    );
  // Later injections become pre-planned conditions when branching earlier.
  return {
    ...s,
    actions: s.actions.slice(0, round * 2),
    ...(s.events
      ? {
          events: s.events.map((e) =>
            e.step >= round * 2 ? { ...e, step: 0 } : e,
          ),
        }
      : {}),
  };
}
export function simulateTeam(
  o: Options,
  choices: readonly ("confirm" | "hold" | "skip")[],
): Run {
  const { label, ...link } = profiles[o.profile];
  const c: Config = {
    ...defaults,
    ...link,
    seed: o.seed,
    duration: 60,
    interval: 2,
    policy: "strict",
  };
  const motion = encounter(o.seed, choices);
  const reports = emit(motion, c.interval).filter((p) => {
    const t = motion.tracks[p.index];
    return t.start < t.end;
  });
  // Stable per-round draws: skipping actor B cannot re-roll reports from
  // later pairs. Each round has unique track indices, so histories can merge.
  const streams = [0, 1, 2].map((i) =>
    transmit(
      reports.filter((p) => p.index >> 1 === i),
      o.events?.some((e) => e.round === i && e.kind === "blackout")
        ? { ...c, loss: 100 }
        : c,
      i + 4,
    ),
  );
  const frames = streams[0].frames.map((_, t) => {
    const source: (Packet | undefined)[] = [],
      receiver: (Packet | undefined)[] = [];
    for (const s of streams) {
      s.frames[t].source.forEach((p, i) => (source[i] = p));
      s.frames[t].receiver.forEach((p, i) => (receiver[i] = p));
    }
    return { source, receiver };
  });
  const arrivals = streams
    .flatMap((s) => s.arrivals)
    .sort((a, b) => a.at - b.at || a.sent - b.sent || a.index - b.index);
  const sum = (key: "dropped" | "late" | "stale") =>
    streams.reduce((v, s) => v + s.metrics[key], 0);
  return {
    ...motion,
    frames,
    arrivals,
    reports,
    metrics: {
      gap: frames
        .slice(0, 60)
        .filter((f) => f.source.some((p, i) => p?.rev !== f.receiver[i]?.rev))
        .length,
      overwrites: 0,
      stale: sum("stale"),
      late: sum("late"),
      dropped: sum("dropped"),
    },
  };
}
export function evaluate(s: Session) {
  if (
    !Object.hasOwn(profiles, s.profile) ||
    typeof s.profile !== "string" ||
    !Number.isInteger(s.seed) ||
    s.seed < 1 ||
    s.seed > 999999 ||
    !Array.isArray(s.actions) ||
    s.actions.length > 6
  )
    throw Error(
      tr(
        "合同演習の設定を確認してください。",
        "Check the team exercise settings.",
      ),
    );
  checkEvents(s);
  const run = simulateTeam(
    s,
    [0, 1, 2].map((i) =>
      s.actions[2 * i + 1] === "approve"
        ? "confirm"
        : s.actions[2 * i + 1]
          ? "hold"
          : "skip",
    ),
  );
  const rounds = [0, 1, 2].map((i) => {
    const n = i * 2,
      t = clock[n],
      track = run.tracks[n];
    const received = run.frames[t].receiver[n] ?? null;
    const current = run.frames[t + 1].source[n]!;
    const send = s.actions[n] ?? null,
      review = s.actions[n + 1] ?? null;
    // The request freezes the source copy. A late reply cannot change a
    // previous decision, even when the exercise is replayed or restored.
    const query = send === "query" ? lookup(s, i, t) : null;
    const submitted =
      send === "relay"
        ? received
        : query?.status === "on_time"
          ? run.frames[t].source[n]!
          : null;
    const valid = !!submitted && submitted.rev === current.rev;
    if (
      (s.actions.length > n &&
        (!["relay", "query", "defer"].includes(send) ||
          (send === "relay" && !received))) ||
      (s.actions.length > n + 1 &&
        (!["approve", "hold"].includes(review) ||
          (review === "approve" && !valid)))
    )
      throw Error(
        tr(
          "担当または報告の版が不一致です。",
          "The desk or report version does not match.",
        ),
      );
    const hit = run.contacts.find((x) => x.pair === i);
    const min = closest(run, i);
    return {
      i,
      t,
      id: track.id,
      received,
      current,
      send,
      query,
      submitted,
      review,
      valid,
      hit: hit?.at ?? null,
      min,
    };
  });
  return { run, rounds };
}
export type Result = ReturnType<typeof evaluate>;
export type Round = Result["rounds"][number];
export function advance(
  s: Session,
  step: number,
  role: Role,
  action: Action,
): Session {
  if (step !== s.actions.length || step >= 6 || roleAt(step) !== role)
    throw Error(
      tr(
        "この手順の入力はすでに終了しました。",
        "This step is already complete.",
      ),
    );
  const next = { ...s, actions: [...s.actions, action] };
  evaluate(next);
  return next;
}
export function example(o: Options): Session {
  const setup = restart({ ...o, actions: [] });
  const r = evaluate(setup);
  return {
    ...setup,
    actions: r.rounds.flatMap(
      (x) =>
        [
          x.received ? "relay" : "defer",
          x.received?.rev === x.current.rev ? "approve" : "hold",
        ] as Action[],
    ),
  };
}
export const outcome = (r: Round) =>
  !r.review
    ? tr("未決定", "Pending")
    : r.review === "hold"
      ? tr("見送り", "Hold")
      : r.hit !== null
        ? tr("模擬接触", "Simulated contact")
        : tr("すれ違い", "Pass");
export function record(s: Session) {
  const { run, rounds } = evaluate(s);
  return {
    ...(s.legacy
      ? { schema: "jbmd-team/1" }
      : { schema: "jbmd-team/2", events: s.events ?? [] }),
    profile: s.profile,
    seed: s.seed,
    actions: s.actions,
    rounds: rounds.slice(0, Math.ceil(s.actions.length / 2)).map((r) => ({
      ...(s.legacy ? {} : { query: r.query }),
      at: r.t,
      id: r.id,
      received: r.received?.rev ?? null,
      source: r.current.rev,
      submitted: r.submitted?.rev ?? null,
      reviewAt: r.review ? r.t + 1 : null,
      contact: r.hit === null ? null : +r.hit.toFixed(5),
      minimum: r.min ? +r.min.distance.toFixed(5) : null,
    })),
    metrics: run.metrics,
  };
}
export function restoreTeam(raw: string): Session {
  if (raw.length > 32768)
    throw Error(tr("記録が大きすぎます。", "The record is too large."));
  const o = JSON.parse(raw);
  const legacy = o?.schema === "jbmd-team/1";
  if (!legacy && o?.schema !== "jbmd-team/2")
    throw Error(
      tr("合同演習の記録を選んでください。", "Choose a team exercise record."),
    );
  const s: Session = {
    profile: o.profile,
    seed: o.seed,
    actions: o.actions,
    ...(legacy
      ? { legacy: true }
      : o.events?.length
        ? { events: o.events }
        : {}),
  };
  const sorted = (v: unknown) =>
    JSON.stringify(v, (_, x) =>
      x && typeof x === "object" && !Array.isArray(x)
        ? Object.fromEntries(
            Object.keys(x)
              .sort()
              .map((k) => [k, x[k]]),
          )
        : x,
    );
  if (sorted(record(s)) !== sorted(o))
    throw Error(
      tr(
        "再計算と一致しません。",
        "The saved record does not match the replay.",
      ),
    );
  return s;
}

// The role window only needs its visible report history. Never send trajectories,
// other seats' frames, the seed, future reports or undisclosed results.
export type Snapshot = {
  role: Role;
  step: number;
  at: number;
  id: string;
  done: boolean;
  active: boolean;
  messages: {
    rev: number;
    sent: number;
    at: number;
    point: [number, number, number];
  }[];
  valid: boolean;
  lookup: "arrived" | "missing" | "legacy" | null;
};
export function snapshot(result: Result, n: number, role: Role): Snapshot {
  const i = Math.min(2, Math.floor(n / 2)),
    r = result.rounds[i],
    at = r.t + (role === "review" ? 1 : 0);
  const active = n < 6 && roleAt(n) === role;
  const messages: Snapshot["messages"] = [];
  if (active && role === "receive") {
    for (const p of result.run.arrivals)
      if (p.index === 2 * i && p.at <= at && p.decision === "apply" && p.point)
        messages.push({ rev: p.rev, sent: p.sent, at: p.at, point: p.point });
  } else if (active && r.submitted?.point)
    messages.push({
      rev: r.submitted.rev,
      sent: r.submitted.sent,
      at,
      point: r.submitted.point,
    });
  return {
    role,
    step: n,
    at,
    id: r.id,
    active,
    done: n === 6,
    messages,
    valid: active && role === "review" && r.valid,
    lookup:
      active && role === "review" && r.query
        ? !r.submitted
          ? "missing"
          : r.query.wait === 0
            ? "legacy"
            : "arrived"
        : null,
  };
}
export function seatRun(s: Snapshot): Run {
  const frames: Run["frames"] = [];
  let last: Packet | undefined;
  for (let t = 0; t <= s.at; t++) {
    for (const p of s.messages)
      if (p.at === t)
        last = { rev: p.rev, sent: p.sent, index: 0, point: p.point };
    frames.push({ source: [], receiver: [last] });
  }
  return {
    frames,
    reports: [],
    arrivals: [],
    contacts: [],
    metrics: { gap: 0, dropped: 0, overwrites: 0, late: 0, stale: 0 },
    tracks: [
      {
        id: s.id,
        side: 0,
        pair: 0,
        points: [[0, 0, 0]],
        start: 0,
        end: 0,
        contact: false,
      },
    ],
  };
}
