import { language, subscribeLanguage, serverText, tr } from "./i18n.ts";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { MapControls, useMap } from "./japan";
import { Chart, Frame, State } from "./chart";
import { Suite, SuitePage } from "./suite";
import { LanguageSwitch } from "./LanguageSwitch";
import { ReportTrace, decisionLabels } from "./trace";
import "./ui.css";
import { Flight } from "./flight";
import { Lab, Viewer } from "./lab";
import { City } from "./city";
import { Mark, Glyph } from "./icons";
import { SpaceWeather, UtcClock } from "./feeds";
import "./console.css";
import { Team, Seat, seatLink } from "./teamPanel";
import "./i18n.css";

type Example = { id: string; title: string; description: string; end: number };
type Meta = {
  run: string;
  case: string;
  receiver: string;
  started: string;
  end: number;
  mode: string;
  scenario: Example;
};
type Trial = { meta: Meta; frames: Frame[]; status: string; reason: string };
type Entry = Meta & { status: string };
type Server = {
  suite: Suite | null;
  recomputing: boolean;
  revision: number;
  active: string | null;
  speed: number;
  fault: string;
  instance: string;
};
// Store the facts returned by the server so switching language also updates
// any comparison that is already visible.
type CheckResult =
  | { kind: "rerun"; id: string }
  | { kind: "mismatch" | "blocked"; reasons: string[] }
  | { kind: "match" }
  | { kind: "different"; ticks: number[] };

function checkMessage(result: CheckResult) {
  switch (result.kind) {
    case "rerun":
      return tr(
        `新しい試行 ${result.id} で全イベントが一致しました`,
        `All events match in new run ${result.id}.`,
      );
    case "mismatch":
      return (
        result.reasons.map(serverText).join(tr("、", ", ")) ||
        tr("再計算結果が不一致です", "Recomputed results differ.")
      );
    case "blocked":
      return (
        tr("比較不可　", "Cannot compare · ") +
        result.reasons.map(serverText).join(tr("、", ", "))
      );
    case "match":
      return tr("全イベント一致", "All events match.");
    case "different":
      return result.ticks.length
        ? tr(
            `受信状態が異なる時刻　${result.ticks.join("、")} 秒`,
            `Receiver states differ at ${result.ticks.join(", ")} s.`,
          )
        : tr(
            "状態は一致。イベント列に差があります",
            "The states match, but the event sequences differ.",
          );
  }
}
const resultNames: Record<string, string> = {
  get running() {
    return tr("記録中", "Recording");
  },
  get incomplete() {
    return tr("未完了", "Incomplete");
  },
  get passed() {
    return tr("合格", "Pass");
  },
  get failed() {
    return tr("不合格", "Fail");
  },
  get example() {
    return tr("サンプル", "Sample");
  },
};
const pad = (v: number) => String(v).padStart(2, "0");
const at = (v: number) => "00:" + pad(v);
const receiverLabel = (r: string) =>
  r === "strict"
    ? tr("版管理あり", "Versioned")
    : r === "last"
      ? tr("到着順（比較用）", "Arrival order (test)")
      : tr("外部受信機", "External receiver");
const transport = (s: Entry) =>
  s.mode === "process"
    ? tr("別プロセス", "Separate processes")
    : tr("メモリ", "In memory");
const stamp = (s: string) =>
  new Date(s).toLocaleString(tr("ja-JP", "en-GB"), {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const entryText = (a: Entry) =>
  [a.case, receiverLabel(a.receiver), stamp(a.started), a.run.slice(0, 6)].join(
    tr(" ・ ", " · "),
  );
async function api(path: string, post?: object) {
  const response = await fetch(
    "/api/" + path,
    post
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-JBMD": "1" },
          body: JSON.stringify(post),
        }
      : {},
  );
  const data = await response.json();
  if (!response.ok)
    throw Error(
      typeof data.detail === "string"
        ? data.detail
        : "入力内容を確認してください",
    );
  return data;
}
function stateText(state: State, id: string) {
  let v = state[id];
  return v
    ? (v.zone ? tr("区画 ", "Zone ") + v.zone : tr("終了", "Ended")) +
        " · v" +
        v.rev
    : "—";
}
function Icon({ type }: { type: string }) {
  const d: Record<string, string> = {
    back: "M19 5 9 12l10 7z M5 5v14",
    next: "M5 5l10 7-10 7z M19 5v14",
    play: "M6 4l13 8-13 8Z",
    pause: "M8 5v14M16 5v14",
    folder: "M3 6h7l2 2h9v11H3z",
    download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    reset: "M4 5v6h6M4 11a8 8 0 1 1 2 7",
    end: "M5 6l7 6-7 6M13 6l7 6-7 6",
  };
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="icon">
      <path
        d={d[type]}
        fill={["play", "back", "next"].includes(type) ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function App() {
  const map = useMap();
  const [cases, setCases] = useState<Example[]>([]);
  const [trial, setTrial] = useState<Trial | null>(null);
  const [runs, setRuns] = useState<Entry[]>([]);
  const [focus, setFocus] = useState("T-07");
  const [cursor, setTick] = useState(13);
  const tick = Math.floor(cursor);
  const [reverse, setReverse] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [online, setOnline] = useState(false);
  const [server, setServer] = useState<Server | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [panel, setPanel] = useState<
    "run" | "3d" | "suite" | "lab" | "city" | "team"
  >(["#team", "#team-demo"].includes(location.hash) ? "team" : "lab");
  const [history, setHistory] = useState(false);
  const [other, setOther] = useState("");
  const [factor, setFactor] = useState("none");
  const [result, setResult] = useState<CheckResult>();
  const selected = useRef("");
  const requests = useRef(0);
  const tail = useRef(true);
  const current = trial?.meta;
  const id = current?.run || "";
  const cid = current?.case || "S01";
  const sample = trial?.status === "example";
  const live = !!id && id === server?.active;
  const suiteRunning = server?.suite?.status === "running";
  const locked = !!server?.active || suiteRunning || !!server?.recomputing;
  const cur = trial?.frames[tick];
  const end = trial?.meta.end ?? 20;
  const max = Math.max(0, (trial?.frames.length ?? 1) - 1);
  const go = (n: number) => {
    tail.current = live && n >= max;
    setPlaying(false);
    setTick(Math.max(0, Math.min(max, n)));
  };
  const guard = async (task: () => Promise<void>) => {
    setPending(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPending(false);
    }
  };
  async function loadList() {
    setRuns(await api("runs"));
  }
  async function openRun(run: string, follow = false, refresh = false) {
    selected.current = run;
    const req = ++requests.current;
    const row: Trial = await api("runs/" + run);
    if (req !== requests.current || selected.current !== run) return;
    if (
      row.meta.run !== run ||
      row.frames.some(
        (f, i) =>
          f.run !== run ||
          f.tick !== i ||
          [...f.delivered, ...f.emitted].some((m) => m.run !== run),
      )
    )
      throw Error("試行ID・連番の不一致");
    setTrial(row);
    if (!refresh) {
      setOther("");
      setResult(undefined);
      setPlaying(false);
      setReverse(false);
      tail.current = follow;
      setTick(
        Math.max(
          0,
          follow
            ? row.frames.length - 1
            : Math.min(
                row.frames.length - 1,
                row.frames.find((f) => f.errors.length)?.tick ?? 13,
              ),
        ),
      );
    } else if (tail.current) setTick(Math.max(0, row.frames.length - 1));
  }
  async function showExample(caseId: string, receiver: string) {
    selected.current = "";
    const token = ++requests.current;
    const row = await api("example/" + caseId + "?receiver=" + receiver);
    if (requests.current !== token) return;
    setPlaying(false);
    setReverse(false);
    setOther("");
    setTrial(row);
    setResult(undefined);
    setTick(
      caseId === "S01" && receiver === "last"
        ? 18
        : caseId === "S04"
          ? 16
          : caseId === "S05"
            ? 15
            : caseId === "S02" || caseId === "S06"
              ? 14
              : 13,
    );
  }
  useEffect(() => {
    let stopped = false,
      ws: WebSocket,
      timer: number,
      version = "",
      previous = "";
    const connect = () => {
      ws = new WebSocket("ws://" + location.host + "/ws");
      ws.onmessage = async (ev) => {
        const s: Server = JSON.parse(ev.data);
        const next = s.instance + "-" + s.revision;
        if (next === version && previous === s.active) return;
        version = next;
        previous = s.active || "";
        setServer(s);
        setOnline(true);
        if (s.fault) setError(s.fault);
        try {
          if (selected.current) await openRun(selected.current, true, true);
          if (!s.active && s.suite?.status !== "running") await loadList();
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        }
      };
      ws.onclose = () => {
        if (stopped) return;
        version = "";
        setOnline(false);
        timer = window.setTimeout(connect, 1100);
      };
    };
    guard(async () => {
      setCases(await api("cases"));
      await loadList();
      const state: Server = await api("state");
      if (state.suite?.status === "running") setPanel("suite");
      if (state.active) {
        setPanel("3d");
        await openRun(state.active, true);
      } else await showExample("S01", "strict");
    });
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      ws.close();
    };
  }, []);
  useEffect(() => {
    if (!playing || live) return;
    let token = 0,
      last = performance.now(),
      playhead = cursor;
    function advance(now: number) {
      const delta = (Math.max(0, now - last) * speed) / 1000;
      last = now;
      playhead += reverse ? -delta : delta;
      setTick(Math.min(max, Math.max(0, playhead)));
      if (reverse ? playhead <= 0 : playhead >= max) setPlaying(false);
      else token = requestAnimationFrame(advance);
    }
    token = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(token);
  }, [playing, live, speed, reverse, max, id, cid]);
  async function start(pace = "play") {
    if (!current) return;
    setPlaying(false);
    setOther("");
    setResult(undefined);
    if (speed === 0.5) setSpeed(1);
    tail.current = true;
    const info = await api("runs", {
      case: cid,
      receiver: current.receiver === "last" ? "last" : "strict",
      pace,
    });
    setServer(await api("state"));
    await openRun(info.run, true);
    await loadList();
    if (!(await api("state")).active) {
      await openRun(info.run, true, true);
      await loadList();
    }
  }
  function control(action: string) {
    tail.current = true;
    guard(async () => {
      setServer(await api("runs/" + id + "/control/" + action, {}));
      await openRun(id, true, true);
    });
  }
  const toggle = () => {
    if (live) control(server?.speed ? "pause" : speed === 4 ? "fast" : "play");
    else {
      if (!playing && cursor >= max) setTick(0);
      setReverse(false);
      setPlaying(!playing);
    }
  };
  const active = live ? !!server?.speed : playing;
  const visible = trial?.frames.slice(0, tick + 1) ?? [];
  const diff = trial?.frames.filter((f) => f.errors.length) ?? [];
  const del = visible
    .flatMap((f) =>
      f.delivered.map((m, i) => ({ ...m, action: f.decisions[i] })),
    )
    .reverse();
  const ids = ["T-07", "T-12", "T-23"];
  const view = trial?.frames || [];
  const code =
    current?.receiver === "external"
      ? "strict"
      : (current?.receiver ?? "strict");
  const allowCheck =
    !live && !sample && ["passed", "failed"].includes(trial?.status ?? "");
  const changes =
    (cur &&
      ids.filter((k) => stateText(cur.source, k) !== stateText(cur.state, k))
        .length) ||
    0;
  const clockSpeed = live
    ? server?.speed && server.speed > 0
      ? server.speed
      : speed === 4
        ? 4
        : 1
    : speed;
  const heading = live
    ? active
      ? tr("実行中", "Running")
      : tr("一時停止", "Paused")
    : trial?.status === "running"
      ? tr("未確定", "Unconfirmed")
      : resultNames[trial?.status ?? ""] || tr("準備中", "Preparing");
  return (
    <>
      <header>
        <div className="bar">
          <Mark />
          <nav aria-label={tr("表示切替", "Workspace")}>
            <button
              aria-pressed={panel === "lab"}
              onClick={() => {
                setPanel("lab");
                setPlaying(false);
              }}
            >
              <Glyph name="lab" />
              {tr("物理演習", "Flight lab")}
            </button>
            <button
              aria-pressed={panel === "team"}
              onClick={() => {
                setPanel("team");
                setPlaying(false);
              }}
            >
              <Glyph name="diagram" />
              {tr("合同演習", "Team exercise")}
            </button>
            <button
              aria-pressed={panel === "3d"}
              onClick={() => setPanel("3d")}
            >
              <Glyph name="globe" />
              {tr("3Dビュー", "3D replay")}
            </button>
            <button
              aria-pressed={panel === "run"}
              onClick={() => setPanel("run")}
            >
              <Glyph name="map" />
              {tr("演習コンソール", "Console")}
            </button>
            <button
              aria-pressed={panel === "suite"}
              onClick={() => {
                setPlaying(false);
                setPanel("suite");
              }}
            >
              <Glyph name="compare" />
              {tr("比較試験", "Test suite")}
              {suiteRunning ? tr(" · 実行中", " · Running") : ""}
            </button>
            <button
              aria-pressed={panel === "city"}
              onClick={() => {
                setPanel("city");
                setPlaying(false);
              }}
            >
              <Glyph name="city" />
              {tr("都市ビュー", "City")}
            </button>
          </nav>
          <span className="filler" />
          <LanguageSwitch />
          <SpaceWeather />
          <span className="network" data-on={online}>
            <i />
            {online
              ? tr("ローカル接続", "Local")
              : tr("再接続中", "Reconnecting")}
          </span>
          <button
            aria-label={tr("試行履歴", "History")}
            className="archive-open"
            onClick={() =>
              guard(async () => {
                await loadList();
                setHistory(true);
              })
            }
          >
            <Glyph name="history" /> <span>{tr("試行履歴", "History")}</span>
          </button>
          <UtcClock />
        </div>
      </header>
      <main className={"page-" + panel}>
        {error && (
          <div className="warn" role="alert">
            {serverText(error)}{" "}
            <button onClick={() => setError("")}>
              {tr("閉じる", "Close")}
            </button>
          </div>
        )}
        <Lab enabled={panel === "lab"} />
        <Team enabled={panel === "team"} />
        {panel === "city" && <City />}
        <div hidden={panel !== "suite"}>
          <SuitePage
            cases={cases}
            report={server?.suite}
            locked={locked || pending || !online || !cases.length}
            start={() =>
              guard(async () => {
                await api("suite", {});
                const next: Server = await api("state");
                setServer((old) =>
                  old?.instance === next.instance &&
                  old.revision > next.revision
                    ? old
                    : next,
                );
              })
            }
            open={(run, pair, second) =>
              guard(async () => {
                await openRun(run);
                if (selected.current !== run) return;
                setOther(pair || "");
                setFactor("receiver");
                setFocus("T-07");
                if (second !== undefined) setTick(second);
                setPanel("run");
              })
            }
          />
        </div>
        {panel !== "3d" && panel !== "run" ? null : trial && current ? (
          <>
            <section className="settings">
              <div className="selector">
                <label>
                  {tr("演習シナリオ", "Scenario")}
                  <select
                    aria-label={tr("演習シナリオ", "Scenario")}
                    value={cid}
                    disabled={pending || locked}
                    onChange={(e) =>
                      guard(() => showExample(e.target.value, code))
                    }
                  >
                    {cases.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id}　{serverText(c.title)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {tr("受信ロジック", "Receiver")}
                  <select
                    aria-label={tr("受信ロジック", "Receiver")}
                    value={current.receiver}
                    disabled={pending || locked}
                    onChange={(e) =>
                      guard(() => showExample(cid, e.target.value))
                    }
                  >
                    {[
                      "strict",
                      "last",
                      ...(current.receiver === "external" ? ["external"] : []),
                    ].map((r) => (
                      <option value={r} key={r}>
                        {receiverLabel(r)}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="filler" />
                {live ? (
                  <>
                    <button disabled={pending} onClick={() => control("stop")}>
                      {tr("中断", "Stop")}
                    </button>
                    <button
                      className="primary"
                      onClick={() => control("finish")}
                    >
                      <Icon type="end" />
                      {tr("最後まで実行", "Run to end")}
                    </button>
                  </>
                ) : suiteRunning ? (
                  <button onClick={() => setPanel("suite")}>
                    {tr("比較試験を表示", "View test suite")}
                  </button>
                ) : server?.recomputing ? (
                  <button disabled>{tr("再計算中…", "Recomputing…")}</button>
                ) : server?.active ? (
                  <button
                    className="primary"
                    onClick={() => guard(() => openRun(server!.active!, true))}
                  >
                    {tr("進行中の試行へ", "View active run")}
                  </button>
                ) : (
                  <>
                    <button
                      disabled={
                        pending || !online || current.receiver === "external"
                      }
                      onClick={() => guard(() => start("finish"))}
                    >
                      <Icon type="end" />
                      {tr("一括実行", "Run instantly")}
                    </button>
                    <button
                      disabled={
                        pending || !online || current.receiver === "external"
                      }
                      className="primary"
                      onClick={() =>
                        guard(() => start(speed === 4 ? "fast" : "play"))
                      }
                    >
                      <Icon type="play" />
                      {tr("演習開始", "Start run")}
                    </button>
                  </>
                )}
              </div>
              <div className="intro">
                <span className="status" data-state={trial.status}>
                  {heading}
                </span>
                {sample
                  ? tr("記録前のプレビュー", "Preview · Unsaved")
                  : current.run.slice(0, 8)}
                <span className="divider" />
                {serverText(current.scenario.description)}
              </div>
            </section>
            <div className={"dashboard " + (panel === "3d" ? "in3d" : "")}>
              {panel === "3d" ? (
                <Flight
                  frames={view}
                  time={cursor}
                  liveSpeed={
                    live &&
                    online &&
                    tick === max &&
                    tick < end &&
                    (server?.speed === 1 || server?.speed === 4)
                      ? server.speed
                      : 0
                  }
                  focus={focus}
                  select={setFocus}
                  flat={() => setPanel("run")}
                  go={go}
                />
              ) : (
                <>
                  <div className="maps">
                    {(["A", "B"] as const).map((side) => (
                      <Chart
                        key={side}
                        {...{
                          map,
                          side,
                          tick,
                          frames: view,
                          focus,
                          select: setFocus,
                        }}
                      />
                    ))}
                  </div>
                  <MapControls {...map} />
                </>
              )}
              <div className="timeline">
                <div className="controls">
                  {!live && (
                    <button
                      className="rewind"
                      title={tr("逆再生", "Play in reverse")}
                      aria-label={tr("逆再生", "Play in reverse")}
                      aria-pressed={playing && reverse}
                      disabled={!max}
                      onClick={() => {
                        if (playing && reverse) {
                          setPlaying(false);
                          return;
                        }
                        if (cursor <= 0) setTick(max);
                        setReverse(true);
                        setPlaying(true);
                      }}
                    >
                      <svg
                        viewBox="0 0 22 18"
                        className="icon"
                        aria-hidden="true"
                      >
                        <path
                          d="M11 2 1 9l10 7V2m10 0L11 9l10 7V2"
                          fill="currentColor"
                        />
                      </svg>
                    </button>
                  )}
                  <button
                    aria-label={tr("先頭へ", "Go to start")}
                    title={tr("先頭へ", "Go to start")}
                    onClick={() => go(0)}
                  >
                    <Icon type="reset" />
                  </button>
                  <button
                    aria-label={tr("1秒戻る", "Back 1 second")}
                    disabled={cursor <= 0}
                    onClick={() =>
                      go(panel === "3d" && !live ? cursor - 1 : tick - 1)
                    }
                  >
                    <Icon type="back" />
                  </button>
                  <button
                    className="round"
                    aria-label={
                      active
                        ? tr("一時停止", "Pause")
                        : live
                          ? tr("再開", "Resume")
                          : tr("再生", "Play")
                    }
                    onClick={toggle}
                  >
                    <Icon type={active ? "pause" : "play"} />
                  </button>
                  <button
                    aria-label={tr("1秒進む", "Forward 1 second")}
                    disabled={live ? !!server?.speed : tick >= max}
                    onClick={() =>
                      live && tick === max
                        ? control("step")
                        : go(panel === "3d" && !live ? cursor + 1 : tick + 1)
                    }
                  >
                    <Icon type="next" />
                  </button>
                  <b className="clock">
                    {at(tick)}
                    {panel === "3d" && !live && (
                      <span className="tenth">
                        .{Math.floor(cursor * 10) % 10}
                      </span>
                    )}{" "}
                    <small>/ {at(end)}</small>
                  </b>
                  <select
                    className="speed"
                    aria-label={tr("再生速度", "Playback speed")}
                    value={clockSpeed}
                    onChange={(e) => {
                      setSpeed(+e.target.value);
                      if (live && active)
                        control(+e.target.value === 4 ? "fast" : "play");
                    }}
                  >
                    {!live && <option value="0.5">0.5×</option>}
                    <option value="1">1×</option>
                    <option value="4">4×</option>
                  </select>
                  <span className="filler" />
                  {live && tick < max ? (
                    <button onClick={() => go(max)}>
                      {tr("最新へ", "Go live")}
                    </button>
                  ) : null}
                  <div className="legend">
                    <span>
                      <i />
                      {tr("受信イベント", "Arrival")}
                    </span>
                    <span>
                      <i />
                      {tr("不一致", "Mismatch")}
                    </span>
                  </div>
                </div>
                <div className="rail">
                  <input
                    type="range"
                    aria-label={tr("演習時刻", "Exercise time")}
                    min={0}
                    max={end}
                    step={panel === "3d" && !live ? 0.1 : 1}
                    value={panel === "3d" && !live ? cursor : tick}
                    onChange={(e) => go(+e.target.value)}
                    style={{
                      background: `linear-gradient(90deg,#64cdd4 0 ${cursor * 5}%,#344a5d ${cursor * 5}% 100%)`,
                    }}
                  />
                  {view.map((f) =>
                    f.errors.length || f.delivered.length ? (
                      <button
                        key={f.tick}
                        className={"marker " + (f.errors.length ? "bad" : "")}
                        aria-label={tr(
                          `${f.tick}秒へ移動`,
                          `Jump to ${f.tick}s`,
                        )}
                        style={{ left: f.tick * 5 + "%" }}
                        onClick={() => go(f.tick)}
                      />
                    ) : null,
                  )}
                  {[0, 5, 10, 15, 20].map((t) => (
                    <small key={t} style={{ left: t * 5 + "%" }}>
                      {at(t)}
                    </small>
                  ))}
                </div>
              </div>
            </div>
            <ReportTrace
              frames={visible}
              focus={focus}
              go={go}
              complete={
                tick === end &&
                ["example", "passed", "failed"].includes(trial.status)
              }
            />
            <div className="lower">
              <section>
                <h2>
                  {tr("航跡の照合", "Track comparison")}
                  <span className={cur?.errors.length ? "fail" : "ok"}>
                    {!cur
                      ? tr("待機中", "Waiting")
                      : cur.errors.length
                        ? tr("期待値と不一致", "Unexpected")
                        : tr("期待値と一致", "As expected")}
                  </span>
                </h2>
                <table>
                  <thead>
                    <tr>
                      <th>{tr("航跡", "Track")}</th>
                      <th>{tr("発信 A", "Source A")}</th>
                      <th>{tr("受信 B", "Receiver B")}</th>
                      <th>{tr("期待値", "Expected")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cur &&
                      ids.map((k) => (
                        <tr
                          key={k}
                          data-focus={focus === k}
                          onClick={() => setFocus(k)}
                        >
                          <td>
                            <button className="link">{k}</button>
                          </td>
                          <td>{stateText(cur.source, k)}</td>
                          <td
                            className={
                              stateText(cur.expected.state, k) !==
                              stateText(cur.state, k)
                                ? "fail"
                                : stateText(cur.source, k) !==
                                    stateText(cur.state, k)
                                  ? "amber"
                                  : ""
                            }
                          >
                            {stateText(cur.state, k)}
                          </td>
                          <td>{stateText(cur.expected.state, k)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                <p className="caption">
                  {cur?.errors.length
                    ? ids
                        .filter(
                          (k) =>
                            stateText(cur.expected.state, k) !==
                            stateText(cur.state, k),
                        )
                        .map(
                          (k) =>
                            k +
                            tr("　受信 ", " · Received ") +
                            stateText(cur.state, k) +
                            tr(" ／ 期待 ", " / Expected ") +
                            stateText(cur.expected.state, k),
                        )
                        .join(tr("、", ", ")) ||
                      tr(
                        "報告の判定が期待値と異なります",
                        "The receiver decision differs from the expected result.",
                      )
                    : tr(
                        "発信と受信の差　",
                        "Source vs. receiver differences · ",
                      ) +
                      changes +
                      tr(
                        " 件　／　判定は受信側の期待値と照合",
                        " · Decisions are checked against the expected receiver state.",
                      )}
                </p>
              </section>
              <section>
                <h2>
                  {tr("受信ログ", "Arrival log")}
                  <span className="count">
                    {tr(`${del.length} 件`, String(del.length))}
                  </span>
                </h2>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>{tr("受信時刻", "Received")}</th>
                        <th>{tr("航跡", "Track")}</th>
                        <th>{tr("版", "Rev")}</th>
                        <th>{tr("遅延", "Delay")}</th>
                        <th>{tr("判定", "Decision")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {del.map((m) => (
                        <tr
                          key={m.seq + "." + m.attempt}
                          onClick={() => {
                            go(m.at);
                            setFocus(m.id);
                          }}
                        >
                          <td>
                            <button className="link">{at(m.at)}</button>
                          </td>
                          <td>{m.id}</td>
                          <td>v{m.rev}</td>
                          <td>{m.at - m.sent} s</td>
                          <td className={m.action === "apply" ? "ok" : "amber"}>
                            {decisionLabels[m.action]}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!del.length && (
                    <p className="caption">
                      {tr(
                        "まだ報告は届いていません。",
                        "No reports have arrived yet.",
                      )}
                    </p>
                  )}
                </div>
              </section>
            </div>
            <section className="report">
              <h2>
                {tr("試行の検証", "Verify run")}{" "}
                <span>
                  {sample
                    ? tr("サンプル表示", "Sample")
                    : current.run.slice(0, 8)}
                </span>
              </h2>
              <div className="row">
                {sample ? (
                  <span>
                    {tr(
                      "「演習開始」または「一括実行」で装置を起動し、試行を記録します。",
                      "Choose “Start run” or “Run instantly” to start both processes and record the run.",
                    )}
                  </span>
                ) : (
                  <>
                    {diff.length ? (
                      <button className="fail" onClick={() => go(diff[0].tick)}>
                        {tr("最初の不一致", "First mismatch")}　
                        {at(diff[0].tick)}
                      </button>
                    ) : (
                      <span>
                        {tr("記録済み", "Recorded")} {view.length} / {end + 1}{" "}
                        {tr("刻み", "ticks")}
                      </span>
                    )}
                    <span className="filler" />
                    <button
                      disabled={
                        !allowCheck ||
                        pending ||
                        locked ||
                        current.receiver === "external"
                      }
                      onClick={() =>
                        guard(async () => {
                          const r = await api("runs/" + id + "/recompute", {});
                          setResult(
                            r.same
                              ? { kind: "rerun", id: r.run.slice(0, 8) }
                              : { kind: "mismatch", reasons: r.reasons },
                          );
                          await loadList();
                        })
                      }
                    >
                      {tr("再計算", "Recompute")}
                    </button>
                    <a
                      className="button"
                      href={"/api/runs/" + id + "/export"}
                      download
                    >
                      <Icon type="download" />
                      {tr("記録を保存", "Save record")}
                    </a>
                  </>
                )}
              </div>
              {allowCheck && (
                <div className="row">
                  <select
                    aria-label={tr("比較対象", "Compare with")}
                    value={other}
                    onChange={(e) => {
                      setOther(e.target.value);
                      setResult(undefined);
                    }}
                  >
                    <option value="">
                      {tr("別の試行を選択", "Select another run")}
                    </option>
                    {runs
                      .filter((a) => a.run !== id)
                      .map((a) => (
                        <option key={a.run} value={a.run}>
                          {entryText(a)}
                        </option>
                      ))}
                  </select>
                  <select
                    aria-label={tr("変更する条件", "Variable")}
                    value={factor}
                    onChange={(e) => {
                      setFactor(e.target.value);
                      setResult(undefined);
                    }}
                  >
                    <option value="none">
                      {tr("同一条件", "Same conditions")}
                    </option>
                    <option value="delay">
                      {tr("配信遅延のみ", "Delay only")}
                    </option>
                    <option value="receiver">
                      {tr("受信機のみ", "Receiver only")}
                    </option>
                  </select>
                  <button
                    disabled={!other || id === other}
                    onClick={() =>
                      guard(async () => {
                        const r = await api(
                          "compare?left=" +
                            id +
                            "&right=" +
                            other +
                            "&change=" +
                            factor,
                        );
                        setResult(
                          !r.comparable
                            ? { kind: "blocked", reasons: r.reasons }
                            : r.same
                              ? { kind: "match" }
                              : { kind: "different", ticks: r.changed },
                        );
                      })
                    }
                  >
                    {tr("比較する", "Compare")}
                  </button>
                </div>
              )}
              {result && <p role="status">{checkMessage(result)}</p>}
            </section>
          </>
        ) : (
          <p>{tr("演習環境を読み込んでいます…", "Loading exercise…")}</p>
        )}
        <footer>
          {tr(
            "JBMD2　/　統合防空演習研究基盤",
            "JBMD2 / Air defense exercise simulator",
          )}{" "}
          <span>
            {tr(
              "架空演習　·　研究用プロトタイプ",
              "Fictional scenarios · Research prototype",
            )}
          </span>
        </footer>
      </main>
      {history && (
        <div className="shade" onClick={() => setHistory(false)}>
          <section
            className="history"
            role="dialog"
            aria-label={tr("試行履歴", "History")}
            onClick={(e) => e.stopPropagation()}
          >
            <h2>
              {tr("試行履歴", "History")}
              <button onClick={() => setHistory(false)}>
                {tr("閉じる", "Close")}
              </button>
            </h2>
            {!runs.length && (
              <p className="caption">
                {tr(
                  "標準7事例の試行はまだありません。物理演習では「ファイル」から再生記録を保存できます。",
                  "No runs yet for the seven standard cases. To save a Flight lab replay, open File.",
                )}
              </p>
            )}
            {runs.map((a) => (
              <button
                className="entry"
                key={a.run}
                disabled={pending}
                onClick={() =>
                  guard(async () => {
                    await openRun(a.run, a.run === server?.active);
                    setPanel("run");
                    setHistory(false);
                  })
                }
              >
                <span>{entryText(a)}</span>
                <small>
                  {transport(a)}　
                  {a.status === "running" && server?.active !== a.run
                    ? tr("未確定", "Unconfirmed")
                    : resultNames[a.status]}
                </small>
              </button>
            ))}
          </section>
        </div>
      )}
    </>
  );
}
// Keep the tree mounted when the operator changes language. In particular,
// never replace the open session, its WebSocket or its current replay time.
function ConsoleRoot() {
  const locale = React.useSyncExternalStore(subscribeLanguage, language);
  React.useLayoutEffect(() => {
    document.documentElement.lang = locale;
    document.title = "JBMD2 | " + tr("演習コンソール", "Exercise console");
  }, [locale]);

  if (location.pathname === "/viewer") return <Viewer />;
  return seatLink ? <Seat link={seatLink} /> : <App />;
}

createRoot(document.getElementById("root")!).render(<ConsoleRoot />);
