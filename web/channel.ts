// Compare both policies on exactly the same emitted packets and delivery draws.
// The transport is injected so the browser and headless tests share one model.
import type { Config, Packet, Run, Stream, transmit } from "./experiment";

function firstArrivals(stream: Stream) {
  const first = new Map<string, number>();
  for (const p of stream.arrivals) {
    const key = p.index + "/" + p.rev;
    if (!first.has(key)) first.set(key, p.at - p.sent);
  }
  const delays = Array.from(first.values()).sort((a, b) => a - b);
  const rank = (p: number) => delays[Math.ceil(p * delays.length) - 1] ?? null;
  return { count: delays.length, p50: rank(0.5), p95: rank(0.95) };
}

export function compareChannel(c: Config, run: Run, send: typeof transmit) {
  const alternate = send(run.reports, {
    ...c,
    policy: c.policy === "strict" ? "last" : "strict",
  });
  const strict = c.policy === "strict" ? run : alternate;
  const last = c.policy === "last" ? run : alternate;
  // The final frame is an instant, not an additional second of exposure.
  const rows = strict.frames.slice(0, c.duration).map((frame, t) => {
    const a = frame.receiver,
      b = last.frames[t].receiver;
    const differs = (r: (Packet | undefined)[]) =>
      frame.source.flatMap((p, i) => (p?.rev !== r[i]?.rev ? [i] : []));
    const split = frame.source.flatMap((_, i) =>
      a[i]?.rev !== b[i]?.rev ? [i] : [],
    );
    const left = differs(a),
      right = differs(b);
    const index = split[0] ?? left[0] ?? right[0];
    return {
      t,
      strict: left,
      last: right,
      split,
      index,
      source: frame.source[index],
      a: a[index],
      b: b[index],
    };
  });
  const divergent = rows.filter((r) => r.split.length);
  // If the policies agree throughout, step through source gaps instead.
  const events = divergent.length
    ? divergent
    : rows.filter((r) => r.strict.length);
  const starts = events
    .filter((r, i) => !i || r.t > events[i - 1].t + 1)
    .map((r) => r.t);
  return {
    rows,
    starts,
    gap: { strict: strict.metrics.gap, last: last.metrics.gap },
    split: divergent.length,
    delay: firstArrivals(run),
    total: run.reports.length,
    ids: run.tracks.map((t) => t.id),
    c,
  };
}

export function pairedTrials(
  c: Config,
  reports: Packet[],
  send: typeof transmit,
) {
  const a: Config = { ...c, policy: "strict" };
  const b: Config = { ...c, policy: "last" };
  let shorter = 0,
    equal = 0,
    longer = 0,
    change = 0;
  const count = 100;
  for (let i = 0; i < count; i++) {
    const diff =
      send(reports, a, i).metrics.gap - send(reports, b, i).metrics.gap;
    if (diff < 0) shorter++;
    else if (diff > 0) longer++;
    else equal++;
    change += diff;
  }
  return { count, shorter, equal, longer, mean: change / count };
}

export type ChannelReport = ReturnType<typeof compareChannel>;

export function channelCsv({ rows, ids, c }: ChannelReport) {
  // Fields come only from validated settings, generated IDs and counters.
  const keys = Object.keys(c).sort() as (keyof Config)[];
  const tracks = (indexes: number[]) => indexes.map((i) => ids[i]).join(" ");
  return (
    [
      [
        "second",
        "strict_mismatches",
        "last_mismatches",
        "different_receivers",
        "strict_ids",
        "last_ids",
        "different_receiver_ids",
        ...keys,
      ],
      ...rows.map((r) => [
        r.t,
        r.strict.length,
        r.last.length,
        r.split.length,
        tracks(r.strict),
        tracks(r.last),
        tracks(r.split),
        ...keys.map((k) => c[k]),
      ]),
    ]
      .map((row) => row.join(","))
      .join("\r\n") + "\r\n"
  );
}
