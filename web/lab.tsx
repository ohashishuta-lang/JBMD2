import React, { useState, useMemo, useEffect, useRef } from "react";
import {
  defaults,
  simulate,
  scenes,
  hz,
  position,
  presets,
  repeated,
  restoreRecord,
  saveRun,
  scenario,
  stopAt,
  type Config,
  type Run,
  type Scenario,
  type Packet,
} from "./experiment";
import { Field, tones } from "./field";
import { Share, Watch, type PublicState } from "./room";
import { Glyph, SymbolMark } from "./icons";
import "./lab.css";
import { ChannelPanel } from "./channelPanel";

const fmt = (seconds: number) =>
  [Math.floor(seconds / 60), Math.floor(seconds) % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
const stamp = (n: number) => fmt(n) + "." + Math.floor((n * 10 + 1e-8) % 10);
const caps = (p?: Packet) => (p ? (p.point ? "v" + p.rev : "終了") : "—");
const storageKey = "jbmd.lab.v1.scenarios";
const draftKey = "jbmd.lab.v1.latest";
function storeList(): Scenario[] {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length > 24) throw Error();
    return arr.map(scenario);
  } catch {
    throw Error(
      "保存済みシナリオを読み込めません。ブラウザの保存設定か記録を確認してください。",
    );
  }
}
function download(data: unknown, name: string) {
  const link = document.createElement("a"),
    url = URL.createObjectURL(
      new Blob([JSON.stringify(data)], { type: "application/json" }),
    );
  link.href = url;
  link.download = "JBMD2-" + name + ".json";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function Settings({
  value,
  change,
}: {
  value: Scenario;
  change: (s: Scenario) => void;
}) {
  const c = value.config;
  function field<K extends keyof Config>(k: K, v: Config[K]) {
    change({ ...value, config: { ...c, [k]: v } });
  }
  const fields: [keyof Config, string, number, number][] = [
    ["seed", "乱数シード", 1, 999999],
    ["delay", "基本遅延（秒）", 0, 8],
    ["jitter", "追加遅延の上限（秒）", 0, 6],
    ["loss", "欠落率（%）", 0, 80],
    ["duplicate", "重複率（%）", 0, 50],
  ];
  return (
    <div className="lf-grid">
      <label>
        演習名
        <input
          maxLength={40}
          value={value.name}
          onChange={(e) => change({ ...value, name: e.target.value })}
        />
      </label>
      <label>
        飛行パターン
        <select
          value={c.pattern}
          onChange={(e) =>
            field("pattern", e.target.value as Config["pattern"])
          }
        >
          {Object.entries(scenes).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <label>
        演習時間
        <select
          value={c.duration}
          onChange={(e) =>
            field("duration", +e.target.value as Config["duration"])
          }
        >
          {[30, 60, 120, 300].map((n) => (
            <option key={n} value={n}>
              {fmt(n)}
            </option>
          ))}
        </select>
      </label>
      <label>
        重力の強さ
        <select
          value={c.gravity}
          onChange={(e) =>
            field("gravity", +e.target.value as Config["gravity"])
          }
        >
          {[80, 100, 120].map((n) => (
            <option key={n} value={n}>
              {n / 100} 倍
            </option>
          ))}
        </select>
      </label>
      <label>
        発信間隔
        <select
          value={c.interval}
          onChange={(e) =>
            field("interval", +e.target.value as Config["interval"])
          }
        >
          {[1, 2, 4].map((n) => (
            <option key={n} value={n}>
              {n} 秒
            </option>
          ))}
        </select>
      </label>
      <label>
        受信ロジック
        <select
          value={c.policy}
          onChange={(e) => field("policy", e.target.value as Config["policy"])}
        >
          <option value="strict">版管理あり</option>
          <option value="last">到着順（比較用）</option>
        </select>
      </label>
      {fields.map(([k, name, min, max]) => (
        <label key={k}>
          {name}
          <input
            type="number"
            min={min}
            max={max}
            step={1}
            required
            value={Number.isFinite(c[k]) ? c[k] : ""}
            onChange={(e) => field(k, e.target.valueAsNumber)}
          />
        </label>
      ))}
    </div>
  );
}
function Editor({
  current,
  apply,
  close,
}: {
  current: Scenario;
  apply: (s: Scenario) => void;
  close: () => void;
}) {
  const [draft, change] = useState(current),
    [saved, save] = useState<Scenario[]>([]),
    [error, notify] = useState("");
  useEffect(() => {
    try {
      save(storeList());
    } catch (e) {
      notify(String(e));
    }
  }, []);
  return (
    <form
      className="lf-box lf-editor"
      onSubmit={(e) => {
        e.preventDefault();
        try {
          const data = scenario(draft),
            isSave =
              (e.nativeEvent as SubmitEvent).submitter?.getAttribute("name") ===
              "save";
          if (isSave) {
            const lib = storeList();
            if (lib.some((m) => m.name === data.name))
              throw Error(
                "同じ演習名が保存されています。別の名前を入力してください。",
              );
            if (lib.length >= 24)
              throw Error(
                "保存上限は24件です。JSONへの書き出しを利用してください。",
              );
            localStorage.setItem(storageKey, JSON.stringify([data, ...lib]));
          }
          apply(data);
        } catch (e) {
          notify(String(e));
        }
      }}
    >
      <div className="lf-flex">
        <h2>シナリオ編集</h2>
        <button type="button" onClick={close}>
          変更を破棄
        </button>
      </div>
      <div className="lf-presets">
        {[...presets.map(([name, config]) => ({ name, config })), ...saved].map(
          (s, i) => (
            <button
              type="button"
              key={i}
              onClick={() => {
                change(s);
                notify("");
              }}
            >
              {i >= presets.length ? "保存済　" : ""}
              {s.name}
            </button>
          ),
        )}
      </div>
      <Settings value={draft} change={change} />
      <div className="lf-flex">
        <small>
          演習条件はこのブラウザに最大24件保存できます。発信した報告の一部が遅延・欠落・重複します。
        </small>
        <button type="submit">適用のみ</button>
        <button className="primary" type="submit" name="save">
          保存して適用
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
type PanelProps = {
  run: Run;
  time: number;
  config: Config;
  index: number;
  select: (i: number) => void;
  seek?: (t: number) => void;
};
const sideName = ["飛来側", "模擬迎撃側"];
type Both = [boolean, boolean];
function Roster({
  run,
  time,
  index,
  select,
  config,
  sides,
  flip,
}: PanelProps & { sides: Both; flip: (s: number) => void }) {
  const [term, search] = useState(""),
    [diffOnly, filter] = useState(false);
  useEffect(() => {
    search("");
    filter(false);
  }, [config]);
  const wave = Math.min(Math.floor(time / 30), config.duration / 30 - 1);
  const frame = run.frames[Math.floor(time)];
  const different = (i: number) =>
    frame.source[i]?.rev !== frame.receiver[i]?.rev;
  const all = run.tracks
    .map((_, i) => i)
    .filter(
      (i) => Math.floor(run.tracks[i].start / 30) === wave || i === index,
    );
  const matches = all.filter(
    (i) =>
      run.tracks[i].id
        .replace("-", "")
        .includes(term.toUpperCase().replace(/[-\s]/g, "")) &&
      (!diffOnly || different(i)),
  );
  return (
    <aside className="lf-aside">
      <div className="pane-head">
        <Glyph name="list" />
        航跡一覧{" "}
        <em>
          {matches.length === all.length
            ? all.length
            : matches.length + " / " + all.length}
        </em>
        <span className="filler" />
        <small>第 {wave + 1} 群</small>
      </div>
      <div className="roster-search">
        <label>
          <Glyph name="search" />
          <input
            aria-label="航跡を検索"
            placeholder="航跡 ID を検索"
            value={term}
            onChange={(e) => search(e.target.value)}
          />
          {term && (
            <button onClick={() => search("")} aria-label="検索解除">
              <Glyph name="x" size={13} />
            </button>
          )}
        </label>
        <button
          aria-label="発信と受信で版が異なる航跡のみ"
          title="版が異なる航跡のみ"
          aria-pressed={diffOnly}
          onClick={() => filter(!diffOnly)}
        >
          <Glyph name="filter" size={15} />
        </button>
      </div>
      <div className="roster-table">
        <div className="lf-row lf-head">
          <span>航跡</span>
          <span>状態</span>
          <span>発信</span>
          <span>受信</span>
        </div>
        {matches.map((i) => {
          const tr = run.tracks[i],
            p = frame.source[i],
            q = frame.receiver[i];
          return (
            <button
              key={tr.id}
              className="lf-row"
              aria-pressed={i === index}
              onClick={() => {
                if (!sides[tr.side]) flip(tr.side);
                select(i);
              }}
            >
              <b style={{ color: tones[tr.side] }}>
                <SymbolMark side={tr.side} size={16} />
                {tr.id}
              </b>
              <span>
                {time < tr.start
                  ? "待機"
                  : time < tr.end
                    ? "飛行"
                    : tr.contact
                      ? "接触"
                      : "終了"}
              </span>
              <span>{caps(p)}</span>
              <span className={different(i) ? "lf-gold" : ""}>{caps(q)}</span>
            </button>
          );
        })}
        {!matches.length && (
          <div className="no-result">
            一致する航跡がありません
            <button
              onClick={() => {
                search("");
                filter(false);
              }}
            >
              絞り込みを解除
            </button>
          </div>
        )}
      </div>
      <div className="layer-box">
        <div className="pane-head">
          <Glyph name="layers" />
          表示レイヤー
        </div>
        {sideName.map((name, s) => (
          <button key={name} aria-pressed={sides[s]} onClick={() => flip(s)}>
            <span style={{ color: tones[s] }}>
              <SymbolMark side={s} size={17} />
            </span>
            {name}
            <span className="filler" />
            <i />
          </button>
        ))}
      </div>
      <div className="conditions">
        <div className="pane-head">
          <Glyph name="diagram" />
          通信設定
        </div>
        <dl>
          {[
            ["受信方式", config.policy === "strict" ? "版管理あり" : "到着順"],
            ["発信間隔", config.interval + " 秒"],
            [
              "遅延",
              config.delay + " 〜 " + (config.delay + config.jitter) + " 秒",
            ],
            ["欠落 / 重複", config.loss + "% / " + config.duplicate + "%"],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </aside>
  );
}
function Inspector({ run, time, index, seek, select }: PanelProps) {
  const current = run.tracks[index],
    frame = run.frames[Math.floor(time)],
    p = frame.source[index],
    q = frame.receiver[index],
    color = tones[current.side],
    point = position(current, time);
  const n = Math.floor((time - current.start) * hz),
    a = current.points[n],
    b = current.points[n + 1];
  const rate =
    point && a && b ? Math.hypot(...b.map((v, j) => v - a[j])) * hz : null;
  const series = current.points.slice(0, Math.max(0, n + 1));
  const span = Math.max(10, (series.length - 1) / hz),
    width = 232;
  const line = series.map((v, i) => [
    +((i / hz / span) * width).toFixed(2),
    +(68 - v[1] * 2.2).toFixed(2),
  ]);
  const d = line.map(([x, y], i) => (i ? "L" : "M") + x + " " + y).join(" ");
  const last = line.at(-1);
  const arrivals = run.arrivals
    .filter((a) => a.at <= time && a.index === index)
    .reverse();
  const reports: [string, Packet | undefined, number | undefined][] = [
    ["発信", p, p?.sent],
    ["受信", q, arrivals.find((a) => a.decision === "apply")?.at],
  ];
  return (
    <aside className="inspection">
      <div className="pane-head">
        <Glyph name="inspect" />
        航跡詳細
        <span className="filler" />
        <small>第 {Math.floor(current.start / 30) + 1} 群</small>
      </div>
      <div className="object-title">
        <span style={{ color }}>
          <SymbolMark side={current.side} size={26} />
          {current.id}
        </span>
        <em>
          {time < current.start
            ? "待機"
            : time < current.end
              ? "飛行中"
              : current.contact
                ? "接触"
                : "終了"}
        </em>
      </div>
      <div className="other">
        <span>{sideName[current.side]}</span>
        <button onClick={() => select(index ^ 1)}>
          対の航跡　{run.tracks[index ^ 1].id}
          <Glyph name="go" size={12} />
        </button>
      </div>
      <div className="metrics">
        <div>
          <small>高度</small>
          <strong>{point ? point[1].toFixed(2) : "—"}</strong>
        </div>
        <div>
          <small>速さ</small>
          <strong>{rate?.toFixed(2) ?? "—"}</strong>
        </div>
        <div>
          <small>報告経過</small>
          <strong>{q?.point ? (time - q.sent).toFixed(1) + "s" : "—"}</strong>
        </div>
      </div>
      <div className="spark">
        <svg
          viewBox="0 0 232 72"
          role="img"
          aria-label="飛行開始からの相対高度"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="fade-graph" x2="0" y2="1">
              <stop stopColor={color} stopOpacity=".28" />
              <stop offset="1" stopColor={color} stopOpacity=".01" />
            </linearGradient>
          </defs>
          {[2, 24, 46, 68].map((y) => (
            <path
              key={y}
              stroke="#333c46"
              strokeDasharray={y === 68 ? "" : "2 3"}
              d={"M0 " + y + "H232"}
            />
          ))}
          {last && (
            <>
              <path d={d + "L" + last[0] + " 68H0Z"} fill="url(#fade-graph)" />
              <path d={d} stroke={color} strokeWidth="1.6" fill="none" />
              <circle cx={last[0]} cy={last[1]} r="2.7" fill={color} />
            </>
          )}
        </svg>
        <div>
          <span>0s</span>
          <span>高度推移 ・ 相対値</span>
          <span>{span.toFixed(1)}s</span>
        </div>
      </div>
      <div className="channel">
        <div className="pane-head">
          <Glyph name="signal" />
          通信状況
          <span className="filler" />
          <small className={p?.rev !== q?.rev ? "lf-gold" : ""}>
            {!p ? "未発信" : p?.rev !== q?.rev ? "版に差あり" : "版一致"}
          </small>
        </div>
        <dl>
          {reports.map(([k, r, at]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{caps(r)}</dd>
              <dd>{at !== undefined ? fmt(at) : "—"}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="event-feed">
        <div className="pane-head">
          <Glyph name="history" />
          受信履歴<em>{arrivals.length}</em>
        </div>
        {!arrivals.length && <p>まだ受信していません。</p>}
        {arrivals.slice(0, 6).map((entry, i) => (
          <button
            key={i}
            disabled={!seek}
            onClick={() => seek?.(entry.at)}
            aria-label={
              current.id + " 第" + entry.rev + "版 " + entry.at + "秒の受信へ"
            }
          >
            <time>{fmt(entry.at)}</time>
            <i />
            <span>
              {entry.point ? "位置" : "終了"} v{entry.rev}
            </span>
            <span className={entry.older ? "lf-gold" : ""}>
              {entry.decision === "duplicate"
                ? "重複"
                : entry.decision === "stale"
                  ? "棄却"
                  : entry.older
                    ? "旧版採用"
                    : "採用"}
            </span>
          </button>
        ))}
      </div>
    </aside>
  );
}
function Table({ run, index, select, time, seek }: PanelProps) {
  const t = Math.floor(time);
  const rows = run.arrivals
    .filter((a) => a.at <= t)
    .slice(-6)
    .reverse();
  const tr = run.tracks[index];
  const labels = { apply: "採用", stale: "旧版棄却", duplicate: "重複" };
  const history = run.tracks
    .filter((x) => x.side === 0 && x.end <= time)
    .reverse()
    .sort((a, b) => b.end - a.end);
  return (
    <div className="lf-tables">
      <section className="lf-box">
        <div className="lf-flex">
          <h2>受信記録</h2>
          <small>
            直近6通　／　{run.arrivals.filter((a) => a.at <= t).length} 通受信
          </small>
        </div>
        <div className="lf-entry lf-head">
          <span>航跡</span>
          <span>版</span>
          <span>発信</span>
          <span>到着</span>
          <span>採否</span>
        </div>
        {!rows.length && <p>到着した報告はありません。</p>}
        {rows.map((a, k) => (
          <button
            key={k}
            className="lf-entry"
            aria-pressed={a.index === index}
            onClick={() => {
              select(a.index);
              seek?.(a.at);
            }}
          >
            <b style={{ color: tones[run.tracks[a.index].side] }}>
              {run.tracks[a.index].id}
            </b>
            <span>v{a.rev}</span>
            <span>{fmt(a.sent)}</span>
            <span>{fmt(a.at)}</span>
            <span className={a.older ? "lf-gold" : ""}>
              {a.older && a.decision === "apply"
                ? "旧版採用"
                : labels[a.decision]}
            </span>
          </button>
        ))}
      </section>
      <section className="lf-box">
        <div className="lf-flex">
          <h2>模擬迎撃の記録</h2>
          <small>
            {history.filter((r) => r.contact).length} 接触 ／ {history.length}{" "}
            組終了
          </small>
        </div>
        <p>
          架空の2物体が独立して運動します。接触した時点で両方の飛行を終了します。
        </p>
        {history.length === 0 && (
          <p>結果は接触または飛行終了時に表示されます。</p>
        )}
        <div className="lf-results">
          {history.map((r) => (
            <button
              key={r.id}
              onClick={() => {
                select(r.pair * 2);
                seek?.(r.end);
              }}
              aria-pressed={r.pair === tr.pair}
            >
              <span>
                {fmt(r.end)}.
                {String(Math.round((r.end % 1) * 100)).padStart(2, "0")}
              </span>
              <span>
                {r.id} ／ {run.tracks[r.pair * 2 + 1].id}
              </span>
              <b>{r.contact ? "接触" : "非接触"}</b>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
function Compare({ config }: { config: Config }) {
  const [count, set] = useState(100),
    [report, result] = useState<ReturnType<typeof repeated> | null>(null);
  return (
    <section className="lf-box lf-compare">
      <div className="lf-flex">
        <h2>通信条件の反復比較</h2>
        <small>同じ飛行と発信順を使い、配信だけを変えて集計</small>
        <select
          aria-label="試行数"
          value={count}
          onChange={(e) => {
            set(+e.target.value);
            result(null);
          }}
        >
          {[10, 50, 100].map((n) => (
            <option key={n} value={n}>
              {n} 回
            </option>
          ))}
        </select>
        <button
          className="primary"
          onClick={() => result(repeated(config, count))}
        >
          比較を実行
        </button>
      </div>
      {report && (
        <>
          <p>
            発信側と受信側で1つでも版が異なる時間を、1秒ごとに集計。基準は遅延・重複・欠落のない伝送です。未着のまま終了した報告も含め、設定した全時間を集計します。
          </p>
          <div className="lf-measures">
            {[
              ["基準", report.reference.gap],
              ["平均", report.mean],
              ["95%点", report.p95],
              ["最小", report.min],
              ["最大", report.max],
            ].map(([title, v]) => (
              <div key={title}>
                <small>{title}</small>
                <b>{v} 秒</b>
              </div>
            ))}
          </div>
          <div
            className="lf-bars"
            role="img"
            aria-label="試行ごとの版の不一致時間"
          >
            {report.results.map((v, i) => (
              <span
                key={i}
                title={i + 1 + " 回目　" + v.gap + " 秒"}
                style={{
                  height: Math.max(1, (v.gap / config.duration) * 100) + "%",
                }}
              />
            ))}
          </div>
          <div className="lf-flex">
            <small>
              {report.n} 回完了　除外 {report.excluded} 回　／　各試行{" "}
              {config.duration} 秒
            </small>
            <button onClick={() => download(report, "comparison")}>
              比較結果を保存
            </button>
          </div>
        </>
      )}
    </section>
  );
}
function Dashboard({
  controls,
  ...p
}: PanelProps & { controls: React.ReactNode }) {
  const [sides, set] = useState<Both>([true, true]),
    [full, fill] = useState(false);
  useEffect(() => {
    set([true, true]);
    fill(false);
  }, [p.config]);
  const flip = (i: number) =>
    set((a) => (i === 0 ? [!a[0], a[1]] : [a[0], !a[1]]));
  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") fill(false);
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  return (
    <>
      <div className={"lf-box lf-board" + (full ? " full" : "")}>
        <div className="lf-pair">
          <Roster {...p} sides={sides} flip={flip} />
          <Field
            full={full}
            maximize={() => fill(!full)}
            sides={sides}
            run={p.run}
            index={p.index}
            time={p.time}
            select={p.select}
          />
          <Inspector {...p} />
        </div>
        {controls}
      </div>
      <Table {...p} />
    </>
  );
}
export function Lab({ enabled }: { enabled: boolean }) {
  const [record, choose] = useState<Scenario>({
      name: presets[0][0],
      config: defaults,
    }),
    [time, setTime] = useState(8),
    [index, setIndex] = useState(0);
  const [playing, play] = useState(false),
    [speed, pace] = useState(1),
    [edit, editor] = useState(false),
    [msg, notice] = useState("");
  const [menu, toggle] = useState(false),
    upload = useRef<HTMLInputElement>(null);
  const [resume, remember] = useState(false),
    [restart, bump] = useState(0);
  const { config } = record;
  const run = useMemo(() => simulate(config), [config]);
  useEffect(() => {
    try {
      remember(!!localStorage.getItem(draftKey));
    } catch {}
  }, []);
  useEffect(() => {
    if (!enabled) {
      play(false);
      toggle(false);
    }
  }, [enabled]);
  useEffect(() => {
    if (!playing || !enabled) return;
    const start = performance.now();
    let raf = 0;
    function loop(now: number) {
      const next = stopAt(
        time + (Math.max(0, now - start) * speed) / 1000,
        config.duration,
      );
      setTime(next);
      if (next >= config.duration) play(false);
      else raf = requestAnimationFrame(loop);
    }
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, config, enabled, restart]);
  function seek(n: number) {
    play(false);
    setTime(stopAt(n, config.duration));
  }
  function apply(s: Scenario, t = 0) {
    choose(s);
    row.current = Math.min(Math.floor(t / 30), s.config.duration / 30 - 1);
    setIndex(row.current * (s.config.pattern === "swarm" ? 6 : 2));
    setTime(t);
    play(false);
    toggle(false);
    editor(false);
    notice("");
  }
  function restore(raw: string) {
    const s = restoreRecord(raw);
    apply({ name: s.name, config: s.config }, s.time);
    notice("条件を確認して読み込みました。");
  }
  const row = useRef(0);
  const wave = Math.min(Math.floor(time / 30), config.duration / 30 - 1);
  useEffect(() => {
    if (row.current !== wave)
      setIndex(wave * (config.pattern === "swarm" ? 6 : 2));
    row.current = wave;
  }, [wave, config]);
  const pick = (i: number) => setIndex(i);
  const seekTo = (n: number) => {
    row.current = Math.min(Math.floor(n / 30), config.duration / 30 - 1);
    seek(n);
  };
  const selection = Math.min(index, run.tracks.length - 1);
  const p = { time, index: selection, run, config, select: pick, seek: seekTo };
  const end = config.duration;
  const bins = useMemo(() => {
    const ticks = Array.from({ length: end + 1 }, () => 0);
    for (const event of run.arrivals) ticks[event.at]++;
    return ticks;
  }, [run, end]);
  const fileBox = useRef<HTMLDivElement>(null);
  const editorModal = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!enabled || !edit) editorModal.current?.close();
    else editorModal.current?.showModal();
  }, [enabled, edit]);
  useEffect(() => {
    if (!enabled) return;
    function dismiss(e: PointerEvent) {
      if (!fileBox.current?.contains(e.target as Node)) toggle(false);
    }
    function keydown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        toggle(false);
        notice("");
      }
      if (
        e.metaKey ||
        e.altKey ||
        e.ctrlKey ||
        e.defaultPrevented ||
        document.querySelector("dialog[open],.shade,.lf-pop") ||
        (e.target as HTMLElement).closest(
          "input,button,select,textarea,a,[contenteditable=true]",
        )
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        if (!e.repeat) {
          setTime((t) => (t >= end ? 0 : t));
          play((v) => !v);
        }
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        play(false);
        setTime((t) => stopAt(t + (e.key === "ArrowLeft" ? -1 : 1), end));
      }
    }
    document.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", keydown);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", keydown);
    };
  }, [enabled, end]);
  const next = run.contacts.find((e) => e.at > time + 0.001);
  return (
    <section className="lf" hidden={!enabled}>
      <div className="lf-top">
        <div className="scenario-name">
          <span className="scenario-id">SIM</span>
          <h1 title={record.name}>{record.name}</h1>
          <small>
            {scenes[config.pattern]}　·　{config.duration} 秒　·　シード{" "}
            {config.seed}　·　
            {config.policy === "strict" ? "版管理あり" : "到着順"}
          </small>
        </div>
        <div className="lf-tools">
          <Share
            restart={restart}
            enabled={enabled}
            state={{ config, time, speed: playing && enabled ? speed : 0 }}
          />
          <div className="lf-sharing" ref={fileBox}>
            <button onClick={() => toggle(!menu)} aria-expanded={menu}>
              <Glyph name="file" />
              ファイル <Glyph name="down" size={12} />
            </button>
            {menu && (
              <div className="lf-pop lf-menu">
                <button
                  onClick={() => {
                    download(
                      { schema: "jbmd-lab-scenario/1", ...record },
                      "scenario",
                    );
                    toggle(false);
                  }}
                >
                  条件をJSONで保存
                </button>
                <button
                  onClick={() => {
                    const saved = saveRun(record, time);
                    download(saved, "replay");
                    toggle(false);
                    try {
                      localStorage.setItem(draftKey, JSON.stringify(saved));
                      remember(true);
                      notice("再生記録を保存しました。");
                    } catch {
                      notice(
                        "ファイルに保存しました。ブラウザの保存容量が不足しています。",
                      );
                    }
                  }}
                >
                  再生記録を保存
                </button>
                <button onClick={() => upload.current?.click()}>
                  JSONを読み込む
                </button>
                {resume && (
                  <button
                    onClick={() => {
                      try {
                        restore(localStorage.getItem(draftKey) ?? "");
                      } catch (e) {
                        notice(String(e));
                        toggle(false);
                      }
                    }}
                  >
                    前回の保存位置に戻る
                  </button>
                )}
              </div>
            )}
          </div>
          <input
            type="file"
            hidden
            accept=".json,application/json"
            aria-label="物理演習JSON"
            ref={upload}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f)
                try {
                  if (f.size > 2_000_000)
                    throw Error("2 MB以内のJSONを指定してください。");
                  restore(await f.text());
                } catch {
                  notice(
                    "演習ファイルを読み込めません。形式または記録を確認してください。",
                  );
                  toggle(false);
                }
            }}
          />
          <button
            onClick={() => {
              editor(!edit);
              play(false);
              toggle(false);
            }}
            aria-expanded={edit}
          >
            <Glyph name="edit" />
            シナリオ編集
          </button>
          <button
            className="primary"
            onClick={() => {
              seek(0);
              setIndex(0);
              bump((n) => n + 1);
              play(true);
              editor(false);
              toggle(false);
            }}
          >
            <Glyph name="play" size={14} />
            先頭から再生
          </button>
        </div>
      </div>
      {msg && (
        <div className="lf-flex lf-msg" role="status">
          {msg}
          <button onClick={() => notice("")}>閉じる</button>
        </div>
      )}
      <dialog
        ref={editorModal}
        className="editor-dialog"
        aria-label="シナリオ編集"
        onCancel={() => editor(false)}
        onClick={(e) => {
          if (e.target === e.currentTarget) editor(false);
        }}
      >
        {edit && (
          <Editor current={record} apply={apply} close={() => editor(false)} />
        )}
      </dialog>
      {enabled && (
        <Dashboard
          {...p}
          controls={
            <div className="lf-deck">
              <div className="lf-flex lf-play">
                <button
                  aria-label="演習の先頭へ"
                  title="先頭へ"
                  onClick={() => seek(0)}
                >
                  <Glyph name="start" />
                </button>
                <button
                  aria-label="演習を1秒戻す"
                  title="1秒戻す"
                  onClick={() => seek(time - 1)}
                >
                  <Glyph name="back" size={14} />
                </button>
                <button
                  className="lf-go"
                  aria-label={playing ? "演習を一時停止" : "演習を再生"}
                  onClick={() => {
                    if (time >= end) setTime(0);
                    play(!playing);
                  }}
                >
                  <Glyph name={playing ? "pause" : "play"} size={17} />
                </button>
                <button
                  aria-label="演習を1秒進める"
                  title="1秒進める"
                  onClick={() => seek(time + 1)}
                >
                  <Glyph name="next" size={14} />
                </button>
                <b>
                  {stamp(time)} <small>/ {fmt(end)}</small>
                </b>
                <select
                  aria-label="演習速度"
                  value={speed}
                  onChange={(e) => pace(+e.target.value)}
                >
                  {[0.5, 1, 2, 4, 8].map((n) => (
                    <option key={n} value={n}>
                      {n}×
                    </option>
                  ))}
                </select>
                <button
                  className="lf-jump"
                  onClick={() => {
                    if (next) {
                      setIndex(next.pair * 2);
                      seekTo(next.at);
                    }
                  }}
                  disabled={!next}
                >
                  次の接触へ →
                </button>
                <span className="filler" />
                <div className="rail-legend">
                  <i /> 受信時刻 <span>◆</span> 模擬接触
                </div>
                <button
                  className="to-details"
                  aria-label="記録と集計"
                  onClick={() =>
                    document
                      .querySelector(".lf-tables")
                      ?.scrollIntoView({ block: "start" })
                  }
                >
                  <Glyph name="list" size={14} />
                  記録と集計
                  <Glyph name="down" size={12} />
                </button>
              </div>
              <div className="lf-rail">
                <input
                  type="range"
                  min={0}
                  max={end}
                  step={0.05}
                  aria-label="物理演習の時刻"
                  value={time}
                  onChange={(e) => seek(+e.target.value)}
                />
                <div className="t-ruler" />
                <div className="t-volume">
                  {bins.map((count, i) => {
                    return count ? (
                      <i
                        key={i}
                        data-arrived={i <= time}
                        style={{
                          left: (i / end) * 100 + "%",
                          height: Math.min(20, 3 + count * 3) + "px",
                        }}
                        title={fmt(i) + " ・ " + count + "通"}
                      />
                    ) : null;
                  })}
                </div>
                <div
                  className="t-played"
                  style={{ width: (time / end) * 100 + "%" }}
                />
                <div
                  className="t-head"
                  style={{ left: (time / end) * 100 + "%" }}
                />
                {run.contacts.map((c) => (
                  <button
                    key={c.pair}
                    style={{ left: (c.at / end) * 100 + "%" }}
                    onClick={() => {
                      setIndex(c.pair * 2);
                      seekTo(c.at);
                    }}
                    aria-label={c.at + "秒の接触へ"}
                  />
                ))}
                {Array.from({ length: 7 }, (_, k) => (
                  <small key={k} style={{ left: (k / 6) * 100 + "%" }}>
                    {fmt((k * end) / 6)}
                  </small>
                ))}
              </div>
              <div className="t-foot">
                <span>
                  <i />{" "}
                  {playing ? "再生中" : time === end ? "演習終了" : "一時停止"}
                </span>
                <span>演習時間　{end} 秒</span>
                <span>
                  受信済み　{run.arrivals.filter((a) => a.at <= time).length} 通
                </span>
                <span className="filler" />
                <span>SPACE　再生 / 停止</span>
                <span>←　→　1秒移動</span>
              </div>
            </div>
          }
        />
      )}
      {enabled && (
        <ChannelPanel
          config={config}
          run={run}
          seek={(t, i) => {
            if (i !== undefined) setIndex(i);
            seekTo(t);
          }}
        />
      )}
      <Compare key={JSON.stringify(config)} config={config} />
      <p className="lf-note">
        日本地図に模擬航跡を重ねた演習です。地形の起伏は強調しており、航跡は実際の位置や距離、飛行性能を表しません。
      </p>
    </section>
  );
}
function Mirror({ state }: { state: PublicState }) {
  const { config, time, speed } = state;
  const [index, set] = useState(0);
  const run = useMemo(() => simulate(config), [config]);
  const wave = Math.min(Math.floor(time / 30), config.duration / 30 - 1);
  useEffect(() => {
    set(wave * (config.pattern === "swarm" ? 6 : 2));
  }, [wave, config]);
  return (
    <section className="lf">
      <div className="lf-top">
        <h1>{scenes[config.pattern]}　／　物理演習</h1>
        <b>
          {stamp(time)}　{speed ? speed + "×" : "一時停止"}
        </b>
      </div>
      <Dashboard
        run={run}
        config={config}
        time={time}
        index={Math.min(index, run.tracks.length - 1)}
        select={set}
        controls={
          <div className="lf-remote">
            閲覧専用　·　統制席と時計を同期　·　視点は自由に変更できます。
          </div>
        }
      />
    </section>
  );
}
export function Viewer() {
  return <Watch>{(s) => <Mirror state={s} />}</Watch>;
}
