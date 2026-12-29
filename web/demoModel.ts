import type { Point } from "./experiment.ts";
import { demoSession } from "./packs.ts";
import { seatHistory } from "./seatHistory.ts";
import { advance, evaluate, initial, restart, type Session } from "./team.ts";

export type Choice = "relay" | "query";
export type Scenario = 0 | 1;
export type DemoFrame = {
  source: number | null;
  received: number | null;
  submitted: number | null;
  control: Point[];
  receive: Point[];
  review: Point[];
};
export type DemoRound = {
  id: string;
  receivedAt: number;
  deadline: number;
  end: number;
  replyAt: number | null;
  received: number;
  current: number;
  submitted: number | null;
  proceed: boolean;
  frame: (time: number) => DemoFrame;
};

const cache = new Map<string, DemoRound>();

// Mirror examples/compare.mjs. The handoff is the only choice that changes.
function simulate(scenario: Scenario, choice: Choice): DemoRound {
  const session: Session =
    scenario === 0
      ? demoSession()
      : { ...initial, actions: ["relay", "approve", "relay", "hold"] };
  const index = scenario + 1;
  const step = index * 2;
  const sent = advance(restart(session, index), step, "receive", choice);
  const { valid } = evaluate(sent).rounds[index];
  const result = evaluate(
    advance(sent, step + 1, "review", valid ? "approve" : "hold"),
  );
  const r = result.rounds[index];
  const start = result.run.tracks[step].start;
  const end = r.t + 3;
  return {
    id: r.id,
    receivedAt: r.t,
    deadline: r.t + 1,
    end,
    replyAt: r.query?.at ?? null,
    received: r.received!.rev,
    current: r.current.rev,
    submitted: r.submitted?.rev ?? null,
    proceed: r.review === "approve",
    // Use only the time-specific evidence in the three map panels. In
    // particular, a late reply never changes the decision desk's record.
    frame(time) {
      if (!Number.isFinite(time) || time < start)
        return {
          source: null,
          received: null,
          submitted: null,
          control: [],
          receive: [],
          review: [],
        };
      const { control, receive, review } = seatHistory(
        result,
        Math.min(end, time),
      );
      return {
        source: control.source?.rev ?? null,
        received: receive.messages.at(-1)?.rev ?? null,
        submitted: review.messages.at(-1)?.rev ?? null,
        control: control.a.map((p) => [...p]),
        receive: receive.messages.map((m) => [...m.point]),
        review: review.messages.map((m) => [...m.point]),
      };
    },
  };
}

export function getRound(scenario: Scenario, choice: Choice): DemoRound {
  const key = `${scenario}:${choice}`;
  const known = cache.get(key);
  if (known) return known;
  const round = Object.freeze(simulate(scenario, choice));
  cache.set(key, round);
  return round;
}
