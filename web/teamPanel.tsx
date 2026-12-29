import { tr } from "./i18n.ts";
import { LanguageSwitch } from "./LanguageSwitch";
import React, { useState, useEffect, useRef, useMemo } from "react";
import { SeatReplay } from "./seatReplay";
import { DebriefPanel } from "./debriefPanel";
import { demoSession } from "./packs";
import { PackPanel } from "./packPanel";
import { Field } from "./field";
import { Glyph, Mark } from "./icons";
import {
  advance,
  clock,
  evaluate,
  example,
  initial,
  eventLabels,
  inject,
  restart,
  queryRates,
  type Injection,
  labels,
  outcome,
  profiles,
  record,
  restoreTeam,
  roleAt,
  roleNames,
  seatRun,
  snapshot,
  type Session,
  type Snapshot,
  type Role,
  type Profile,
  type Action,
  type Round,
} from "./team";
import "./team.css";
const roles = ["receive", "review"] as const;
const keys = Object.keys(profiles) as Profile[];
const pad = (v: number) => String(v).padStart(2, "0");
const stamp = (v: number) =>
  pad(Math.floor(v / 60)) + ":" + pad(Math.floor(v % 60));
const ver = (p: { rev: number } | null | undefined) =>
  p ? "v" + p.rev : tr("未着", "Missing");
const keyMatch = /^#desk-([a-f0-9-]{36})-(receive|review)$/.exec(location.hash);
type Link = { id: string; role: Role };
export const seatLink: Link | null = keyMatch
  ? { id: keyMatch[1], role: keyMatch[2] as Role }
  : null;
const channelName = (l: Link) => "jbmd-team-v1/" + l.id + "/" + l.role;
type Phase = { snap: Snapshot; epoch: number };
const storage = "jbmd.team.recent.v1";
function save(s: Session) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(record(s), null, 2)], {
      type: "application/json",
    }),
  );
  a.download = "JBMD2-team-" + s.seed + "-" + s.actions.length + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function Evidence({ snap }: { snap: Snapshot }) {
  const p = snap.messages.at(-1),
    rec = snap.role === "receive";
  return (
    <div className="td-evidence">
      <div className="td-sub">
        <Glyph name="signal" />
        {rec
          ? tr("採用した報告", "Accepted report")
          : tr("受け取った報告", "Received report")}
        <span className="filler" />
        <b>{snap.id}</b>
      </div>
      <div className="td-readings">
        <span>
          {tr("報告の版", "Version")}
          <strong>{ver(p)}</strong>
        </span>
        <span>
          {tr("発信時刻", "Sent")}
          <strong>{p ? stamp(p.sent) : "—"}</strong>
        </span>
        <span>
          {tr("経過", "Age")}
          <strong>{p ? snap.at - p.sent + tr(" 秒", " s") : "—"}</strong>
        </span>
      </div>
      {rec ? (
        <>
          <div className="td-sub">
            {tr("受信履歴", "Report history")}{" "}
            <small>{tr("新しい順", "Newest first")}</small>
          </div>
          {snap.messages.length ? (
            <>
              <div className="td-msg">
                <span>{tr("版", "Ver.")}</span>
                <span>{tr("発信", "Sent")}</span>
                <span>{tr("受信", "Received")}</span>
                <span>{tr("遅延", "Delay")}</span>
              </div>
              {snap.messages
                .slice()
                .reverse()
                .map((m, i) => (
                  <div className="td-msg" key={m.rev} data-latest={!i}>
                    <b>v{m.rev}</b>
                    <span>{stamp(m.sent)}</span>
                    <span>{stamp(m.at)}</span>
                    <span>
                      {m.at - m.sent}
                      {tr(" 秒", " s")}
                    </span>
                  </div>
                ))}
            </>
          ) : (
            <p>
              {tr("まだ報告が届いていません。", "No reports have arrived yet.")}
            </p>
          )}
        </>
      ) : (
        <div className="td-check" data-ok={snap.valid}>
          <b>
            {snap.valid
              ? tr("発信元の版と一致", "Matches the source")
              : p
                ? tr("発信元に新しい版あり", "Source has a newer report")
                : tr("報告なし", "No report")}
          </b>
          <p>
            {snap.lookup === "missing"
              ? tr(
                  "照会から1秒。期限までに応答が届きませんでした。",
                  "One second elapsed. No reply arrived by the deadline.",
                )
              : snap.lookup === "arrived"
                ? tr(
                    "照会から1秒で届いた写しです。",
                    "The reply arrived one second after the request.",
                  )
                : snap.lookup === "legacy"
                  ? tr(
                      "旧版の照会で即時に取得した写しです。",
                      "This legacy request returned an immediate reply.",
                    )
                  : p
                    ? tr(
                        "受信席から転送された写しです。",
                        "The receiving desk forwarded this report.",
                      )
                    : tr(
                        "受信席が報告を保留しました。",
                        "The receiving desk withheld the report.",
                      )}
          </p>
        </div>
      )}
    </div>
  );
}
function Decision({
  snap,
  send,
  disabled = false,
}: {
  snap: Snapshot;
  send: (a: Action) => void;
  disabled?: boolean;
}) {
  const rec = snap.role === "receive",
    actions: Action[] = rec ? ["relay", "query", "defer"] : ["approve", "hold"];
  return (
    <div className="td-decision">
      <h2>
        {rec
          ? tr("確認席に何を伝えますか？", "What will you pass on?")
          : tr("この報告で進めますか？", "Proceed with this report?")}
      </h2>
      <p>
        {rec
          ? tr(
              "今の版を渡すか、最新版を照会します。確認席で使えるのは1秒後の期限までに届いた報告だけです。",
              "Forward your copy or request an update. The decision desk can only use reports that arrive within one second.",
            )
          : snap.valid
            ? tr(
                "確認すると模擬機 B が登場します。見送ると A だけが飛行します。",
                "Confirm to add aircraft B. Hold to let A fly alone.",
              )
            : tr(
                "最新版と照合できないため、今回は見送りです。次の場面で別の伝達方法を試せます。",
                "You cannot verify the latest report. Choose Hold, then try another approach next round.",
              )}
      </p>
      {actions.map((a) => (
        <button
          key={a}
          className={
            (a === "relay" && snap.messages.length) ||
            (a === "query" && !snap.messages.length) ||
            (a === "approve" && snap.valid) ||
            (a === "hold" && !snap.valid)
              ? "primary"
              : ""
          }
          disabled={
            disabled ||
            (a === "relay" && !snap.messages.length) ||
            (a === "approve" && !snap.valid)
          }
          onClick={() => send(a)}
        >
          {labels[a]}
          <Glyph name="go" size={13} />
        </button>
      ))}
    </div>
  );
}
function SeatMap({ snap }: { snap: Snapshot }) {
  const run = useMemo(() => seatRun(snap), [snap]);
  const [full, set] = useState(false);
  return (
    <div className={"team-map" + (full ? " td-full" : "")}>
      <Field
        lockedView="受信"
        index={0}
        time={snap.at}
        select={() => {}}
        run={run}
        sides={[true, true]}
        full={full}
        maximize={() => set(!full)}
      />
    </div>
  );
}
// The host serializes all actions. Each same-browser desk receives only its
// filtered checkpoint, never the state of the controlling window.
export function Seat({ link }: { link: Link }) {
  const [phase, show] = useState<Phase | null>(null),
    [live, status] = useState(false);
  const port = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const c = (port.current = new BroadcastChannel(channelName(link)));
    let beat = 0;
    c.onmessage = (e) => {
      if (e.data?.kind !== "state") return;
      const next = e.data.phase as Phase | null;
      if (next && next.snap.role !== link.role) return;
      show((old) =>
        old &&
        next &&
        old.epoch === next.epoch &&
        old.snap.step === next.snap.step
          ? old
          : next,
      );
      beat = Date.now();
      status(true);
    };
    const hello = () => {
      c.postMessage({ kind: "hello" });
      if (Date.now() - beat > 4500) status(false);
    };
    hello();
    const timer = setInterval(hello, 1200);
    return () => {
      clearInterval(timer);
      c.close();
    };
  }, [link]);
  const snap = phase?.snap;
  return (
    <>
      <header>
        <div className="bar">
          <Mark />
          <b>
            {tr("合同演習　/　", "Team exercise / ")}
            {roleNames[link.role]}
          </b>
          <span className="filler" />
          <LanguageSwitch />
          <span className="network" data-on={live}>
            <i />
            {live ? tr("同期中", "Synced") : tr("接続待ち", "Connecting")}
          </span>
        </div>
      </header>
      <main className="page-team">
        <div className="lf td-shell td-seat">
          {live && snap?.active ? (
            <>
              <div className="td-top">
                <span className="scenario-id">{snap.id}</span>
                <h1>{roleNames[link.role]}</h1>
                <b>{stamp(snap.at)}</b>
              </div>
              <div className="td-body">
                <SeatMap snap={snap} />
                <div className="td-right">
                  <Evidence snap={snap} />
                  <Decision
                    snap={snap}
                    send={(action) =>
                      port.current?.postMessage({
                        kind: "decide",
                        epoch: phase!.epoch,
                        step: snap.step,
                        action,
                      })
                    }
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="td-wait" role="status">
              <Glyph name="diagram" size={34} />
              <h1>
                {!live
                  ? tr("統制席に接続中", "Connecting to the control desk")
                  : snap?.done
                    ? tr("全3場面が終了しました", "All three rounds complete")
                    : tr("次の担当を待っています", "Waiting for your turn")}
              </h1>
              <p>
                {!live
                  ? tr(
                      "同じブラウザで統制席の「合同演習」を開いてください。",
                      "Open Team exercise at the control desk in this browser.",
                    )
                  : snap?.done
                    ? tr(
                        "統制席で結果を確認できます。",
                        "Review results at the control desk.",
                      )
                    : tr(
                        "担当の順番になると報告が表示されます。",
                        "Your reports will appear when it is your turn.",
                      )}
              </p>
            </div>
          )}
        </div>
      </main>
    </>
  );
}
function Log({
  rounds,
  n,
  select,
  active,
}: {
  rounds: Round[];
  n: number;
  select: (i: number) => void;
  active: number;
}) {
  return (
    <div className="td-log">
      <div className="td-sub">
        <Glyph name="history" />
        {tr("判断の記録", "Decision log")}
        <span className="filler" />
        <small>{n} / 6</small>
      </div>
      {rounds.map((r) => {
        const done = n > r.i * 2 + 1;
        return (
          <button
            key={r.id}
            aria-pressed={r.i === active}
            disabled={!done}
            onClick={() => select(r.i)}
          >
            <div>
              <b>{r.id}</b>
              <span>
                {done
                  ? outcome(r)
                  : r.i === Math.floor(n / 2)
                    ? tr("進行中", "Active")
                    : tr("待機", "Waiting")}
              </span>
            </div>
            <div>
              <small>{stamp(r.t)}</small>
              {r.send ? labels[r.send] : tr("受信席", "Receiving desk")}
              {r.send && r.submitted
                ? " · " + ver(r.submitted)
                : r.query
                  ? tr(" · 期限切れ", " · Timed out")
                  : ""}
            </div>
            <div>
              <small>{stamp(r.t + 1)}</small>
              {r.review ? labels[r.review] : tr("確認席", "Decision desk")}
            </div>
          </button>
        );
      })}
    </div>
  );
}
function Chart({
  round,
  run,
  time,
  seek,
}: {
  round: Round;
  run: ReturnType<typeof evaluate>["run"];
  time: number;
  seek: (t: number) => void;
}) {
  const start = round.i * 20,
    a = run.tracks[round.i * 2],
    b = run.tracks[round.i * 2 + 1];
  const traces = [a, b].map((tr, i) =>
    tr.end === tr.start ? null : (
      <polyline
        key={i}
        stroke={i ? "#79baff" : "#ff986e"}
        strokeWidth="2"
        fill="none"
        vectorEffect="non-scaling-stroke"
        points={tr.points
          .map(
            (p, k) =>
              (tr.start - start + k / 20) * 15 + "," + (96 - p[1] * 4.8),
          )
          .join(" ")}
      />
    ),
  );
  return (
    <div className="td-chart">
      <div className="td-sub">
        {tr("高度の変化", "Altitude")} <small>{tr("相対値", "Relative")}</small>
      </div>
      <svg
        viewBox="0 0 300 100"
        role="img"
        aria-label={tr(
          "選択した場面の模擬高度",
          "Simulated altitude in the selected round",
        )}
      >
        {[16, 56, 96].map((y) => (
          <path key={y} d={"M0 " + y + "h300"} stroke="#36414c" />
        ))}
        {traces}
        <path
          d={"M" + Math.min(300, Math.max(0, (time - start) * 15)) + " 0v98"}
          stroke="#d8e8f9"
          strokeDasharray="4 3"
        />
      </svg>
      <div className="td-scale">
        {[0, 5, 10, 15, 20].map((t) => (
          <span key={t}>{stamp(t + start)}</span>
        ))}
      </div>
      <button onClick={() => seek(round.min?.at ?? start + 8)}>
        <Glyph name="inspect" />
        {round.hit !== null
          ? tr("接触時刻へ", "Jump to contact")
          : round.min
            ? tr("最接近へ", "Closest approach")
            : tr("判断直後へ", "After decision")}
      </button>
    </div>
  );
}
function Summary({ r }: { r: Round }) {
  return (
    <div className="td-summary">
      <div className="td-sub">
        <Glyph name="inspect" />
        {r.id}
        {tr(" の結果", " result")}
      </div>
      <strong>{outcome(r)}</strong>
      <p>
        {r.review === "hold"
          ? !r.submitted
            ? r.query
              ? tr(
                  "確認の期限までに応答が届かなかったため、見送りになりました。",
                  "No reply arrived by the deadline, so the decision desk had to hold.",
                )
              : tr(
                  "報告が保留されたため、B は登場しません。",
                  "The report was withheld, so B did not join.",
                )
            : r.valid
              ? tr(
                  "報告は一致。確認席が見送りを選択しました。",
                  "The report matched. The decision desk chose to hold.",
                )
              : tr(
                  "提出版と発信版が異なり、B は登場しません。",
                  "The report differed from the source, so B did not join.",
                )
          : r.hit !== null
            ? tr(
                "模擬機の組が演習上の接触範囲に入りました。",
                "The two aircraft came within the simulated contact range.",
              )
            : tr(
                "2機は接触範囲の外を通過しました。",
                "The two aircraft passed outside the contact range.",
              )}
      </p>
      <dl>
        {[
          [tr("受信版", "Received"), ver(r.received)],
          [
            tr("提出版", "Submitted"),
            r.submitted
              ? ver(r.submitted)
              : r.query
                ? tr("期限切れ", "Timed out")
                : tr("保留", "Withheld"),
          ],
          ...(r.query
            ? [
                [
                  tr("照会", "Request"),
                  r.query.at === null
                    ? tr("応答なし", "No reply")
                    : r.query.wait === 0
                      ? tr("即時（旧版）", "Instant (legacy)")
                      : stamp(r.query.at) +
                        (r.query.status === "late"
                          ? tr(" 遅着", " late")
                          : tr(" 期限内", " on time")),
                ],
              ]
            : []),
          [tr("発信版", "Source"), ver(r.current)],
          [
            tr("最接近", "Closest approach"),
            r.min ? r.min.at.toFixed(2) + tr(" 秒", " s") : "—",
          ],
          [
            tr("間隔（相対値）", "Separation (relative)"),
            r.min ? r.min.distance.toFixed(2) : "—",
          ],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
function Comparison({
  s,
  rounds,
  inspect,
}: {
  s: Session;
  rounds: Round[];
  inspect: (i: number) => void;
}) {
  const samples = useMemo(
    () =>
      keys.map(
        (profile) => evaluate(example({ ...restart(s), profile })).rounds,
      ),
    [s],
  );
  return (
    <div className="td-after">
      <h2>
        {tr(
          "判断と通信の振り返り",
          "Compare decisions across channel conditions",
        )}
      </h2>
      <p>
        {tr(
          "同じシードと教官イベントで、届いた版をそのまま渡し、最新版のときだけ進めた場合と比較します。行を選ぶと、自分の判断直後に戻ります。",
          "Compare your run with three channel settings using the same seed and instructor events. In each comparison, the first desk forwards its report and the second proceeds only if it matches. Select a row to replay your decision.",
        )}
      </p>
      <div className="td-line">
        <span>{tr("場面", "Round")}</span>
        <span>{tr("今回の判断", "Your run")}</span>
        {keys.map((k) => (
          <span key={k}>{profiles[k].label}</span>
        ))}
      </div>
      {rounds.map((r, i) => (
        <button key={i} className="td-line" onClick={() => inspect(i)}>
          <b>{r.id}</b>
          <span>{outcome(r)}</span>
          {samples.map((x, j) => (
            <span key={j}>{outcome(x[i])}</span>
          ))}
        </button>
      ))}
    </div>
  );
}

function Instructor({
  session,
  change,
}: {
  session: Session;
  change: (round: number, kind: Injection["kind"] | null) => void;
}) {
  const step = session.actions.length;
  return (
    <details className="td-instructor">
      <summary>
        <Glyph name="edit" />
        {tr("教官イベント", "Instructor events")}{" "}
        <small>{session.events?.length ?? 0} / 3</small>
        <Glyph name="down" size={13} />
      </summary>
      <div className="td-events">
        <p>
          {tr(
            "場面ごとに1件選ぶと即時に設定されます。照会遅延は3秒後に到着、照会停止は応答なし。通常回線の遮断は次の場面から指定できます。照会は別回線です。",
            "Choose one event per round. Changes apply immediately. A delayed reply takes 3 seconds. “No reply” blocks the response. The main channel can go offline from the next round. Update requests use a separate channel.",
          )}
        </p>
        {[0, 1, 2].map((round) => {
          const entry = session.events?.find((e) => e.round === round);
          const locked =
            step > round * 2 ||
            (step === round * 2 && entry?.kind === "blackout");
          return (
            <label key={round}>
              <b>{tr(`第${round + 1}場面`, `Round ${round + 1}`)}</b>
              <select
                aria-label={tr(
                  `第${round + 1}場面のイベント`,
                  `Round ${round + 1} event`,
                )}
                value={entry?.kind ?? ""}
                disabled={locked}
                onChange={(e) =>
                  change(
                    round,
                    (e.target.value || null) as Injection["kind"] | null,
                  )
                }
              >
                <option value="">{tr("指定なし", "None")}</option>
                {Object.entries(eventLabels).map(([kind, text]) => (
                  <option
                    key={kind}
                    value={kind}
                    disabled={kind === "blackout" && step >= round * 2}
                  >
                    {text}
                  </option>
                ))}
              </select>
              <small>
                {locked
                  ? tr("確定済み", "Locked")
                  : entry
                    ? tr("設定済み", "Set")
                    : tr("設定可", "Editable")}
                {entry &&
                  (entry.step
                    ? tr(
                        ` · 手順${entry.step}の後`,
                        ` · after step ${entry.step}`,
                      )
                    : tr(" · 開始時", " · at start"))}
              </small>
            </label>
          );
        })}
      </div>
    </details>
  );
}

export function Team({ enabled }: { enabled: boolean }) {
  const [demo, showDemo] = useState(() => location.hash === "#team-demo");
  const [s, update] = useState<Session>(() => (demo ? demoSession() : initial)),
    [time, at] = useState(demo ? 29 : 6),
    [index, pick] = useState(demo ? 2 : 0);
  const [play, start] = useState(false),
    [speed, rate] = useState(1),
    [full, fill] = useState(false),
    [message, setMessage] = useState<(() => string) | null>(null);
  // Render the notice in the current language even if a desk changes language mid-round.
  function notify(text: (() => string) | null) {
    setMessage(() => text);
  }
  const [resume, remember] = useState(false),
    [modal, settings] = useState(false),
    [seed, setSeed] = useState("247"),
    [profile, setProfile] = useState<Profile>("standard");
  const [separate, split] = useState(false),
    [seen, presence] = useState([false, false]);
  const [id] = useState(() => crypto.randomUUID());
  const [waiting, wait] = useState(false);
  const [triple, compareSeats] = useState(demo);
  const replayControl = useRef<{ pause: () => void }>(null);
  const report = useRef<HTMLDivElement>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const [prior, baseline] = useState<Session | null>(null);
  const before = useMemo(
    () => (prior ? evaluate(prior).rounds : null),
    [prior],
  );
  const upload = useRef<HTMLInputElement>(null),
    dialog = useRef<HTMLDialogElement>(null),
    epoch = useRef(0);
  const result = useMemo(() => evaluate(s), [s]);
  const { run, rounds } = result;
  const n = s.actions.length,
    done = n === 6,
    role = roleAt(n),
    pair = Math.min(2, Math.floor(n / 2));
  const viewing = done || time < pair * 20,
    active = viewing ? Math.min(2, Math.floor(time / 20)) : pair;
  const snap = useMemo(
    () =>
      waiting ? snapshot(result, n - 1, "receive") : snapshot(result, n, role),
    [result, n, role, waiting],
  );
  const filtered = useMemo(() => seatRun(snap), [snap]);
  const state = useRef({ s, enabled, separate, result });
  state.current = { s, enabled, separate, result };
  const lastTime = useRef(time);
  lastTime.current = time;
  const seenAt = useRef([0, 0]);
  function seek(t: number) {
    start(false);
    const next = Math.min(clock[n], Math.max(0, t));
    at(next);
    pick(Math.min(2, Math.floor(next / 20)) * 2);
  }
  function replace(next: Session, now: number, saveLocal = true) {
    epoch.current++;
    showDemo(false);
    if (location.hash === "#team-demo")
      window.history.replaceState(null, "", "#team");
    wait(false);
    compareSeats(false);
    update(next);
    state.current = { ...state.current, s: next, result: evaluate(next) };
    start(false);
    at(now);
    pick(Math.min(2, Math.floor(now / 20)) * 2);
    fill(false);
    notify(null);
    if (saveLocal)
      try {
        localStorage.setItem(storage, JSON.stringify(record(next)));
        remember(true);
      } catch {
        notify(() =>
          tr(
            "ブラウザに記録できません。JSONを保存してください。",
            "Browser storage is unavailable. Save the JSON file instead.",
          ),
        );
      }
  }
  function decide(step: number, who: Role, a: Action) {
    try {
      const next = advance(state.current.s, step, who, a);
      const len = next.actions.length;
      replace(next, clock[len]);
      if (a === "query" && !next.legacy) {
        paused.current = true;
        wait(true);
      }
      if (len % 2 === 0) {
        at(clock[len - 1] + 0.8);
        pick(len - 2);
        start(true);
      }
    } catch {
      notify(() =>
        tr(
          "入力は反映されませんでした。現在の担当と報告を確認してください。",
          "Action rejected. Check the active desk and report.",
        ),
      );
    }
  }
  // Keep playback local. Role windows only advance once the facilitator
  // finishes the previous round's playback or explicitly skips it.
  const paused = useRef(false);
  paused.current = (viewing && !done) || waiting;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => wait(false), 1000);
    return () => clearTimeout(timer);
  }, [waiting, s]);
  const decideRef = useRef(decide);
  decideRef.current = decide;
  useEffect(() => {
    if (!enabled || !separate || typeof BroadcastChannel === "undefined") {
      presence([false, false]);
      return;
    }
    const ports = roles.map((role, i) => {
      const c = new BroadcastChannel(channelName({ id, role }));
      const publish = () => {
        const stateNow = state.current,
          step = stateNow.s.actions.length;
        c.postMessage({
          kind: "state",
          phase: paused.current
            ? null
            : {
                epoch: epoch.current,
                snap: snapshot(stateNow.result, step, role),
              },
        });
      };
      c.onmessage = (e) => {
        const data = e.data;
        if (data?.kind === "hello") {
          seenAt.current[i] = Date.now();
          publish();
        } else if (
          data?.kind === "decide" &&
          !paused.current &&
          state.current.enabled &&
          state.current.separate &&
          data.epoch === epoch.current &&
          data.step === state.current.s.actions.length &&
          roleAt(data.step) === role &&
          typeof data.action === "string"
        ) {
          decideRef.current(data.step, role, data.action);
        }
      };
      publish();
      return { c, publish };
    });
    const timer = setInterval(() => {
      presence(seenAt.current.map((t) => Date.now() - t < 4200));
    }, 800);
    return () => {
      clearInterval(timer);
      for (const { c } of ports) {
        c.postMessage({ kind: "state", phase: null });
        c.close();
      }
    };
  }, [enabled, separate, id, s, viewing, waiting]);
  useEffect(() => {
    try {
      remember(!!localStorage.getItem(storage));
    } catch {}
  }, []);
  useEffect(() => {
    if (!enabled) {
      start(false);
      settings(false);
      fill(false);
    }
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !modal) dialog.current?.close();
    else dialog.current?.showModal();
  }, [enabled, modal]);
  useEffect(() => {
    if (!enabled || !play) return;
    let raf = 0;
    const from = lastTime.current,
      begin = performance.now();
    const limit = done ? 60 : pair * 20;
    let previousPair = Math.floor(from / 20);
    const loop = (t: number) => {
      const next = Math.min(
        limit,
        from + (Math.max(0, t - begin) * speed) / 1000,
      );
      at(next);
      if (previousPair !== Math.floor(next / 20)) {
        previousPair = Math.floor(next / 20);
        pick(Math.min(2, previousPair) * 2);
      }
      if (next >= limit) {
        start(false);
        if (!done) {
          at(clock[n]);
          pick(pair * 2);
        }
      } else raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [s, enabled, play, speed]);
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") fill(false);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  if (!enabled) return null;
  function load(raw: string) {
    try {
      const x = restoreTeam(raw);
      baseline(null);
      replace(x, x.actions.length === 6 ? 10 : clock[x.actions.length]);
      notify(() =>
        tr("記録を再計算して照合しました。", "Record verified by replay."),
      );
    } catch {
      notify(() =>
        tr(
          "合同演習の記録を読み込めません。形式と内容を確認してください。",
          "Cannot load the team exercise record. Check its format and contents.",
        ),
      );
    }
  }
  function reset() {
    replayControl.current?.pause();
    setSeed(String(s.seed));
    setProfile(s.profile);
    settings(true);
    start(false);
  }
  function sample() {
    const x = example(s);
    baseline(null);
    replace(x, 10);
    notify(() =>
      tr(
        "操作例を表示中。届いた版を転送し、一致したときだけ確認した記録です。",
        "Example replay. The first desk forwarded each report. The second proceeded only when it matched the source.",
      ),
    );
    start(true);
  }
  function inspect(i: number) {
    compareSeats(false);
    seek(i * 20 + 10);
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  const p = profiles[s.profile];
  const liveTime = waiting ? clock[n - 1] : viewing ? time : clock[n];
  const inSeat = !viewing && !separate;
  const track = rounds[active];
  const total = done ? 60 : pair * 20;
  return (
    <section className="lf td-shell">
      <div className="td-top">
        <span className="scenario-id">TEAM</span>
        <h1>
          {demo
            ? tr("合同演習　／　照会の比較デモ", "Team exercise / Request demo")
            : tr("合同演習", "Team exercise")}
        </h1>
        <small>
          {s.events?.length ? tr("基本回線　", "Base link · ") : ""}
          {p.label}
          {tr("　·　シード ", " · Seed ")}
          {s.seed}
        </small>
        <span className="filler" />
        {prior && (
          <button
            onClick={() => {
              replace(prior, 10);
              baseline(null);
            }}
          >
            <Glyph name="back" />
            {tr("前回に戻す", "Restore previous run")}
          </button>
        )}
        <button onClick={reset}>
          <Glyph name="edit" />
          {tr("条件・再開", "Settings & resume")}
        </button>
        <button
          onClick={() => {
            start(false);
            split(!separate);
          }}
          disabled={typeof BroadcastChannel === "undefined"}
          aria-pressed={separate}
        >
          <Glyph name="diagram" />
          {separate
            ? tr("1画面に戻す", "Single window")
            : tr("席を分ける", "Split desks")}
        </button>
        <button
          onClick={() => save(s)}
          disabled={waiting || (!n && !s.events?.length)}
        >
          <Glyph name="file" />
          {tr("記録を保存", "Save record")}
        </button>
        <input
          type="file"
          aria-label={tr("合同演習JSON", "Team exercise JSON")}
          hidden
          ref={upload}
          accept=".json,application/json"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            if (f.size > 32768) {
              notify(() =>
                tr(
                  "32 KB以内の記録を指定してください。",
                  "Choose a record no larger than 32 KB.",
                ),
              );
              return;
            }
            try {
              load(await f.text());
            } catch {
              notify(() =>
                tr("ファイルを開けません。", "Cannot open the file."),
              );
            }
          }}
        />
      </div>
      <div className="td-tools" ref={workspace}>
        {s.legacy ? (
          <span className="td-legacy">
            {tr(
              "v0.9 互換再生　·　照会は即時。新しい条件は「条件・再開」から始めてください。",
              "v0.9 legacy replay · Replies are instant. Choose Settings & resume to start a new exercise.",
            )}
          </span>
        ) : (
          !done &&
          !waiting && (
            <Instructor
              session={s}
              change={(round, kind) => {
                try {
                  if (state.current.s !== s) throw Error();
                  const next = inject(s, round, kind);
                  replace(next, time);
                  if (play) start(true);
                  notify(() =>
                    kind
                      ? tr(
                          `第${round + 1}場面の設定を「${eventLabels[kind]}」に変更しました。`,
                          `Round ${round + 1} now uses “${eventLabels[kind]}”.`,
                        )
                      : tr(
                          `第${round + 1}場面のイベントを解除しました。`,
                          `Removed the event from round ${round + 1}.`,
                        ),
                  );
                } catch {
                  notify(() =>
                    tr(
                      "手順が進みました。現在の場面を確認してください。",
                      "The exercise has advanced. Check the current round.",
                    ),
                  );
                }
              }}
            />
          )
        )}
        {done && (
          <div className="td-modes">
            <button aria-pressed={!triple} onClick={() => compareSeats(false)}>
              <Glyph name="map" />
              {tr("全体地図", "Full map")}
            </button>
            <button
              aria-pressed={triple}
              onClick={() => {
                start(false);
                fill(false);
                compareSeats(true);
              }}
            >
              <Glyph name="layers" />
              {tr("3席同時再生", "Three-desk replay")}
            </button>
            <button
              onClick={() => {
                start(false);
                replayControl.current?.pause();
                report.current?.scrollIntoView({ block: "start" });
              }}
            >
              <Glyph name="file" />
              {tr("自動レポートへ", "Debrief")}
            </button>
          </div>
        )}
        {demo && (
          <button
            className="primary"
            onClick={() => {
              replace(restart(s), 6, false);
              notify(() =>
                tr(
                  "照会の比較を開始しました。各場面で「最新版を照会」を選んでください。",
                  "Request demo started. Select “Request update” in each round.",
                ),
              );
            }}
          >
            {tr("自分で試す", "Try it yourself")} <Glyph name="go" size={13} />
          </button>
        )}
        <PackPanel
          session={s}
          onLoad={(x) => {
            baseline(null);
            replace(x, 6, false);
            notify(() =>
              tr(
                "シナリオパックを適用しました。第1場面から開始します。",
                "Scenario pack loaded. Starting at round 1.",
              ),
            );
          }}
        />
      </div>
      {message && (
        <div className="td-banner" role="status">
          {message()}
          <button
            aria-label={tr("通知を閉じる", "Dismiss notice")}
            onClick={() => notify(null)}
          >
            <Glyph name="x" />
          </button>
        </div>
      )}
      {separate && (
        <div className="td-windows">
          <b>{tr("統制席", "Control desk")}</b>
          <span>
            {tr(
              "同じブラウザで各席を開いてください。",
              "Open each desk in this browser.",
            )}
          </span>
          {roles.map((role, i) => (
            <a
              key={role}
              className="button"
              href={"#desk-" + id + "-" + role}
              target="_blank"
              rel="noopener"
              data-online={seen[i]}
            >
              <i />
              {tr(
                `${roleNames[role]}を開く ↗`,
                `Open ${roleNames[role].toLowerCase()} ↗`,
              )}
            </a>
          ))}
        </div>
      )}
      {done && triple ? (
        <SeatReplay
          session={s}
          result={result}
          initialTime={demo ? 29 : 7}
          controlRef={replayControl}
        />
      ) : (
        <div className="td-body">
          <aside className="td-left">
            <div className="td-sub">
              <Glyph name="list" />
              {tr("進行状況", "Progress")}
              <span className="filler" />
              <small>{tr("全3場面", "3 rounds")}</small>
            </div>
            <div className="td-phase">
              <div className="td-round">
                {done
                  ? tr("振り返り", "Debrief")
                  : tr("場面 ", "Round ") + pad((viewing ? active : pair) + 1)}
                <span>
                  {done
                    ? tr("完了", "Complete")
                    : waiting
                      ? tr("照会中", "Pending")
                      : viewing
                        ? tr("再生中", "Playing")
                        : roleNames[role]}
                </span>
              </div>
              <div className="td-lineup">
                {Array.from({ length: 6 }, (_, i) => (
                  <i
                    key={i}
                    data-status={i < n ? "done" : i === n ? "active" : "wait"}
                  />
                ))}
              </div>
              <p>
                {done
                  ? tr(
                      "時刻を移動して判断と結果を比較できます。",
                      "Move the clock to compare decisions and outcomes.",
                    )
                  : waiting
                    ? tr(
                        "応答を待っています。確認の期限は1秒後です。",
                        "Waiting for a reply. The decision is due in one second.",
                      )
                    : viewing
                      ? tr(
                          "判断後の模擬飛行を再生します。",
                          "Replaying the flight after the decision.",
                        )
                      : separate
                        ? tr(
                            `${roleNames[role]}の入力を待っています。`,
                            `Waiting for the ${roleNames[role].toLowerCase()}.`,
                          )
                        : tr(
                            "1画面で受信席と確認席を交代します。各席に届いた情報で判断してください。",
                            "Take turns at the receiving and decision desks. Use only the reports available to each desk.",
                          )}
              </p>
            </div>
            {waiting ? (
              <div className="td-pending" role="status">
                {tr("発信元に照会中…", "Requesting update…")}
                <i />
              </div>
            ) : (
              <Log rounds={rounds} n={n} select={inspect} active={active} />
            )}
            <div className="td-profile">
              <div className="td-sub">
                <Glyph name="signal" />
                {tr("通信条件", "Channel settings")}
              </div>
              <p>
                {tr("発信間隔 2秒　·　遅延 ", "Every 2 s · Delay ")}
                {p.delay}
                {p.jitter ? tr("〜", "–") + (p.delay + p.jitter) : ""}
                {tr("秒", " s")}
                <br />
                {tr("欠落 ", "Loss ")}
                {p.loss}
                {tr("%　·　重複 ", "% · Duplicates ")}
                {p.duplicate}%
                <br />
                {s.legacy ? (
                  tr("照会は即時", "Instant replies")
                ) : (
                  <>
                    {tr("照会の期限内到着 ", "On-time replies ")}
                    {queryRates[s.profile].onTime}%<br />
                    {tr("応答なし ", "No reply ")}
                    {queryRates[s.profile].fail}
                    {tr("%　·　イベント指定前", "% · Before events")}
                  </>
                )}
              </p>
              {!n && (
                <button onClick={sample}>
                  <Glyph name="play" />
                  {tr("操作例を再生", "Play example")}
                </button>
              )}
              {done && (
                <button
                  onClick={() => {
                    baseline(s);
                    replace(restart(s), 6, false);
                  }}
                >
                  <Glyph name="rotate" />
                  {tr("同じ条件で再挑戦", "Retry same setup")}
                </button>
              )}
            </div>
          </aside>
          <div className="td-center">
            <div className="td-strip">
              <b>
                {viewing || separate
                  ? tr("統制席", "Control desk")
                  : roleNames[snap.role]}
              </b>
              <span>{tr("／", "/")}</span>
              <span>
                {waiting
                  ? tr("照会中", "Pending")
                  : viewing
                    ? tr("模擬航跡と受信記録", "Flight and reports")
                    : separate
                      ? tr("全体表示", "Overview")
                      : role === "receive"
                        ? tr("受信記録のみ", "Received reports only")
                        : tr("提出された報告のみ", "Submitted report only")}
              </span>
              <span className="filler" />
              <code>
                {stamp(liveTime)}.{Math.floor(liveTime * 10) % 10}
              </code>
            </div>
            <div className={"team-map" + (full ? " td-full" : "")}>
              <Field
                lockedView={inSeat ? "受信" : undefined}
                index={inSeat ? 0 : index}
                time={liveTime}
                select={inSeat ? () => {} : pick}
                run={inSeat ? filtered : run}
                sides={[true, true]}
                full={full}
                maximize={() => fill(!full)}
              />
            </div>
            <div className="td-transport">
              {viewing ? (
                <>
                  <button
                    aria-label={
                      play
                        ? tr("合同演習を停止", "Pause team exercise")
                        : tr("合同演習を再生", "Play team exercise")
                    }
                    onClick={() => {
                      if (time >= total) {
                        at(0);
                        pick(0);
                      }
                      start(!play);
                    }}
                  >
                    <Glyph name={play ? "pause" : "play"} />
                  </button>
                  <select
                    value={speed}
                    aria-label={tr("合同演習の速度", "Team exercise speed")}
                    onChange={(e) => rate(Number(e.target.value))}
                  >
                    {[0.5, 1, 2, 4].map((v) => (
                      <option key={v} value={v}>
                        {v}×
                      </option>
                    ))}
                  </select>
                  <input
                    type="range"
                    min={0}
                    max={total}
                    step={0.05}
                    aria-label={tr("合同演習の時刻", "Team exercise time")}
                    value={time}
                    onChange={(e) => seek(+e.target.value)}
                  />
                  {!done ? (
                    <button onClick={() => seek(clock[n])}>
                      {tr("次の担当へ", "Next desk")} <Glyph name="go" />
                    </button>
                  ) : (
                    <button
                      onClick={() => {
                        at(0);
                        pick(0);
                        start(false);
                      }}
                    >
                      {tr("先頭へ", "Start")}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <span>
                    <Glyph name="time" />
                    {waiting
                      ? tr("確認期限まで待機中", "Waiting for the deadline")
                      : tr(
                          "判断待ち　·　演習時計を停止中",
                          "Your turn · Clock paused",
                        )}
                  </span>
                  <span className="filler" />
                  <small>
                    {tr("受信　→　確認　→　再生", "Receive → Decide → Replay")}
                  </small>
                </>
              )}
            </div>
          </div>
          <aside className="td-right">
            {viewing ? (
              <>
                <Summary r={track} />
                <Chart run={run} round={track} time={time} seek={seek} />
                {done && (
                  <div className="td-branch">
                    {before && (
                      <p>
                        {tr("前回　", "Previous ")}
                        <b>{outcome(before[active])}</b>
                        {tr("　／　今回　", " / Now ")}
                        <b>{outcome(track)}</b>
                      </p>
                    )}
                    <button
                      onClick={() => {
                        baseline(s);
                        replace(restart(s, active), track.t, false);
                        notify(() =>
                          tr(
                            `${track.id} の受信から再開しました。以降の判断をやり直せます。`,
                            `Back at the receiving desk for ${track.id}. You can change this and later decisions.`,
                          ),
                        );
                      }}
                    >
                      <Glyph name="diagram" />
                      {tr("この場面からやり直す", "Retry this round")}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <Evidence snap={snap} />
                {waiting ? (
                  <div className="td-decision">
                    <h2>{tr("照会中", "Request pending")}</h2>
                    <p>
                      {tr(
                        `確認期限 ${stamp(clock[n])} まで待機しています。`,
                        `Waiting until the decision deadline at ${stamp(clock[n])}.`,
                      )}
                    </p>
                  </div>
                ) : separate ? (
                  <div className="td-decision">
                    <h2>
                      {tr(
                        `${roleNames[role]}で操作してください`,
                        `Continue at the ${roleNames[role].toLowerCase()}`,
                      )}
                    </h2>
                    <p>
                      {tr(
                        "統制席で引き継ぐには「1画面に戻す」を選びます。",
                        "Choose Single window to take over at the control desk.",
                      )}
                    </p>
                  </div>
                ) : (
                  <Decision snap={snap} send={(a) => decide(n, role, a)} />
                )}
              </>
            )}
          </aside>
        </div>
      )}
      {done && (
        <div ref={report} className="td-report">
          <DebriefPanel session={s} result={result} />
          <button
            onClick={() =>
              workspace.current?.scrollIntoView({ block: "start" })
            }
          >
            <Glyph name="back" />
            {tr("再生画面に戻る", "Back to replay")}
          </button>
        </div>
      )}
      {done && <Comparison s={s} rounds={rounds} inspect={inspect} />}
      <p className="lf-note">
        {tr(
          "3組の飛行は演習用の模擬データです。照会は演習用の別経路を使います。接触と間隔は相対単位で計算し、実際の迎撃性能を示しません。",
          "All three flight pairs are simulated. Requests use a separate channel. Contact and separation use relative units and do not measure real interception performance.",
        )}
      </p>
      <dialog
        className="td-modal"
        ref={dialog}
        onCancel={() => settings(false)}
      >
        <div className="td-sub">
          <h2>{tr("合同演習の条件", "Team exercise settings")}</h2>
          <span className="filler" />
          <button
            aria-label={tr("閉じる", "Close")}
            onClick={() => settings(false)}
          >
            <Glyph name="x" />
          </button>
        </div>
        <p>
          {tr(
            "各場面の6秒後に受信席、7秒後に確認席が判断します。確認すると8秒後に模擬機 B が登場します。",
            "In each round the receiving desk acts at 6 seconds and the decision desk at 7 seconds. If confirmed, aircraft B joins at 8 seconds.",
          )}
        </p>
        <label>
          {tr("通信条件", "Channel settings")}
          <select
            value={profile}
            onChange={(e) => setProfile(e.target.value as Profile)}
          >
            {keys.map((k) => (
              <option key={k} value={k}>
                {profiles[k].label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr("乱数シード", "Random seed")}
          <input
            type="number"
            min={1}
            max={999999}
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
          />
        </label>
        <p>
          {tr(
            "新しく始めると表示中の記録が入れ替わります。必要な記録は先に保存してください。",
            "A new exercise replaces the current record. Save it first if you want to keep it.",
          )}
        </p>
        <button
          className="primary"
          disabled={!Number.isInteger(+seed) || +seed < 1 || +seed > 999999}
          onClick={() => {
            baseline(null);
            replace({ seed: +seed, profile, actions: [] }, 6, false);
            settings(false);
          }}
        >
          {tr("新しく始める", "Start new exercise")}
        </button>
        <div className="td-sub">{tr("記録から再開", "Resume from record")}</div>
        <div className="td-actions">
          <button
            onClick={() => {
              settings(false);
              upload.current?.click();
            }}
          >
            {tr("JSONを読み込む", "Load JSON")}
          </button>
          <button
            disabled={!resume}
            onClick={() => {
              settings(false);
              try {
                load(localStorage.getItem(storage) || "");
              } catch {
                notify(() =>
                  tr(
                    "保存した記録を開けません。",
                    "Cannot open the saved record.",
                  ),
                );
              }
            }}
          >
            {tr("直近の記録に戻る", "Restore last record")}
          </button>
        </div>
      </dialog>
    </section>
  );
}
