import { tr } from "./i18n.ts";
import { evaluate, type Injection, type Session } from "./team.ts";

const schema = "jbmd-scenario/1";
export const packLimit = 4096;

// A pack is an exercise setup. Never spread session objects or retain any
// history, including the step at which an instructor made a change.
export function packJSON(s: Session): string {
  if (s.legacy)
    throw Error(
      tr(
        "旧版の照会条件はパックに保存できません。",
        "Legacy request settings cannot be saved as a pack.",
      ),
    );
  evaluate(s);
  const pack = {
    schema,
    profile: s.profile,
    seed: s.seed,
    events: (s.events ?? []).map(({ round, kind }) => ({ round, kind })),
  };
  return JSON.stringify(pack, null, 2) + "\n";
}

function exact(x: unknown, keys: string[]): x is Record<string, unknown> {
  return (
    !!x &&
    typeof x === "object" &&
    !Array.isArray(x) &&
    Object.keys(x).length === keys.length &&
    keys.every((k) => Object.hasOwn(x, k))
  );
}

export function readPack(raw: string): Session {
  if (
    raw.length > packLimit ||
    new TextEncoder().encode(raw).length > packLimit
  )
    throw Error(
      tr(
        "4 KB 以内のパックを選んでください。",
        "Choose a pack no larger than 4 KB.",
      ),
    );
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw Error(
      tr(
        "パックの JSON を読み取れません。",
        "Cannot read the JSON in this pack.",
      ),
    );
  }
  if (
    !exact(data, ["schema", "profile", "seed", "events"]) ||
    data.schema !== schema ||
    !Array.isArray(data.events) ||
    data.events.length > 3 ||
    // All permitted keys and string values are colon-free. Count fields
    // before normalization to reject duplicate keys erased by JSON.parse.
    raw.split(":").length !== 5 + 2 * data.events.length
  )
    throw Error(
      tr(
        "合同演習のシナリオパック（jbmd-scenario/1）を選んでください。",
        "Choose a team exercise scenario pack (jbmd-scenario/1).",
      ),
    );
  const events = data.events.map((e): Injection => {
    if (!exact(e, ["round", "kind"]))
      throw Error(
        tr(
          "教官イベントの項目を確認してください。",
          "Check the instructor event fields.",
        ),
      );
    return {
      round: e.round as number,
      kind: e.kind as Injection["kind"],
      step: 0,
    };
  });
  const next: Session = {
    profile: data.profile as Session["profile"],
    seed: data.seed as number,
    ...(events.length ? { events } : {}),
    actions: [],
  };
  // One authority for all profile, seed, round order and event constraints.
  evaluate(next);
  return next;
}

export const packExamples: { id: string; title: string; setup: Session }[] = [
  {
    id: "baseline",
    get title() {
      return tr("標準演習", "Standard exercise");
    },
    setup: { profile: "standard", seed: 247, actions: [] },
  },
  {
    id: "query-drill",
    get title() {
      return tr("照会の比較", "Request comparison");
    },
    setup: {
      profile: "clear",
      seed: 247,
      actions: [],
      events: [
        { round: 0, kind: "blackout", step: 0 },
        { round: 1, kind: "delay", step: 0 },
        { round: 2, kind: "outage", step: 0 },
      ],
    },
  },
  {
    id: "mixed",
    get title() {
      return tr("複合障害", "Multiple disruptions");
    },
    setup: {
      profile: "slow",
      seed: 247,
      actions: [],
      events: [
        { round: 1, kind: "blackout", step: 0 },
        { round: 2, kind: "outage", step: 0 },
      ],
    },
  },
];

// A read-only starting example. Opening the demo never writes to storage.
export function demoSession(): Session {
  const drill = packExamples.find((e) => e.id === "query-drill")!;
  return {
    ...drill.setup,
    actions: ["query", "approve", "query", "hold", "query", "hold"],
  };
}
