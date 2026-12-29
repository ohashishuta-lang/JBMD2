// Debrief only. Reconstruct the evidence the desks had at each checkpoint.
// Later reports must never rewrite the record of a completed decision.
import { hz, position, type Point, type Track } from "./experiment.ts";
import { snapshot, type Result } from "./team.ts";

function trail(track: Track, time: number) {
  const points: Point[] = [];
  if (track.start < track.end && time >= track.start) {
    const last = Math.min(time, track.end);
    for (let k = 0; track.start + k / hz < last; k += 5)
      points.push(track.points[k]);
    const head = position(track, time);
    if (head) points.push(head);
    else {
      // End events can be between two samples. Do not overshoot or rewind
      // the marker when pausing immediately after a contact.
      const stop = position(track, track.end - 1e-9);
      if (stop) points.push(stop);
    }
  }
  return points;
}

export function seatHistory({ run, rounds }: Result, at: number) {
  const time = Math.min(60, Math.max(0, at));
  const round = Math.min(Math.floor(time / 20), 2);
  const r = rounds[round];
  const i = round * 2;
  const sent = time >= r.t;
  const decided = time >= r.t + 1;
  const source = run.frames[Math.floor(time)].source[i];
  const previous = snapshot({ run, rounds }, i, "receive").messages.filter(
    (m) => m.at <= time,
  );
  const check = snapshot({ run, rounds }, i + 1, "review");
  const query = r.query;
  const lateAt = query?.status === "late" ? query.at : null;
  const late = lateAt !== null && time >= lateAt;
  const hit = run.contacts.find((c) => c.pair === round && c.at <= time);

  return {
    time,
    round,
    id: r.id,
    control: {
      source,
      // Keep the version against which both decisions were checked.
      reference: sent ? r.current.rev : null,
      a: trail(run.tracks[i], time),
      b: trail(run.tracks[i + 1], time),
      hit,
      late: late ? { at: lateAt, rev: r.current.rev } : null,
      failed: decided && query?.status === "failed",
    },
    receive: {
      messages: previous,
      choice: sent ? r.send : null,
    },
    review: {
      messages: decided ? check.messages : [],
      choice: decided ? r.review : null,
      valid: decided ? r.valid : null,
      lookup: decided ? check.lookup : null,
    },
  };
}
