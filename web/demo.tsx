import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createRoot } from "react-dom/client";
import { getRound, type Choice, type Scenario } from "./demoModel.ts";
import { language, tr, setLanguage, subscribeLanguage } from "./i18n.ts";
import { Glyph, Mark } from "./icons.tsx";
import { lonX, latY, project } from "./japan.tsx";
import type { Point } from "./experiment.ts";

declare const __BASEMAP__: string;
declare const __NOTICES__: string;
const mapImage = __BASEMAP__;
const repo = "https://github.com/ohashishuta-lang/JBMD2";
const stamp = (n: number) => "00:" + Math.floor(n).toString().padStart(2, "0");
const version = (n: number | null) => (n === null ? "—" : "v" + n);
const other = (n: Scenario): Scenario => (n === 0 ? 1 : 0);
const seats = ["source", "receive", "review"] as const;
type Seat = (typeof seats)[number];
function Arrow({ out = false }: { out?: boolean }) {
  return (
    <svg
      className="arrow"
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={out ? "M4 16 16 4M5 4h11v11" : "M2 10h15M11 4l6 6-6 6"} />
    </svg>
  );
}
function GitLink({ compact = false }: { compact?: boolean }) {
  return (
    <a
      className={compact ? "git" : "explore"}
      href={repo + (language() === "en" ? "/blob/main/README.en.md" : "")}
      target="_blank"
      rel="noopener"
      data-testid={compact ? "github" : "full-project"}
    >
      {compact ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M8 19Q4 20 3 16L1 15M8 22v-4q0-2 1-2.5Q2 15 2 9.3 2 7 4 5.5 3.2 4 4 1.8 6 2 8.2 3.5q3.8-1 7.6 0Q18 2 20 1.8q.8 2.2 0 3.7Q22 7 22 9.3 22 15 15 15.5q1 .6 1 2.5v4" />
        </svg>
      ) : null}
      {compact ? "GitHub" : tr("GitHubで本体を見る", "Explore JBMD2 on GitHub")}
      <Arrow out />
    </a>
  );
}
// Same synthetic projection as SeatReplay. Geography is a visual backdrop.
const scenes = [
  { lon: 132.5, lat: 33.8, zoom: 2.05 },
  { lon: 141.2, lat: 36.9, zoom: 1.9 },
];
const cities: [number, number, string, string, number, number][] = [
  [130.4, 33.59, "福岡", "Fukuoka", -15, -20],
  [135.5, 34.69, "大阪", "Osaka", 7, -8],
  [139.69, 35.69, "東京", "Tokyo", 8, -7],
  [140.87, 38.27, "仙台", "Sendai", -8, -7],
  [132.46, 34.39, "広島", "Hiroshima", -8, -14],
  [130.56, 31.6, "鹿児島", "Kagoshima", 9, 15],
  [136.91, 35.18, "名古屋", "Nagoya", -8, -10],
  [140.7, 40.82, "青森", "Aomori", -8, 4],
];
function projection(index: Scenario) {
  const { lon, lat, zoom } = scenes[index];
  const view = { x: lonX(lon), y: latY(lat), zoom };
  const coord = (x: number, y: number) => {
    const [a, b] = project(view, x, y);
    return [a - 50, b - 43];
  };
  const [x, y] = coord(136.5, 35.3);
  return {
    coord,
    scale: 0.268 * zoom,
    left: 250 + (53 * 256 - view.x) * 0.268 * zoom,
    top: 137 + (22 * 256 - view.y) * 0.268 * zoom,
    track: ([u, , v]: Point) => [x + u * 5.75 * zoom, y + v * 5.75 * zoom],
  };
}
const maps = [projection(0), projection(1)];
const Terrain = React.memo(function Terrain({
  scenario,
  lang,
}: {
  scenario: Scenario;
  lang: string;
}) {
  const { coord, left, top, scale } = maps[scenario];
  return (
    <svg
      viewBox="0 0 500 274"
      className="terrain"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      <image
        className="land"
        x={left}
        y={top}
        width={1792 * scale}
        height={1792 * scale}
        href={mapImage}
      />
      <g className="grid-lines">
        {Array.from({ length: 14 }, (_, i) => {
          const [x, y] = coord(118 + 2 * i, 22 + 2 * i);
          return <path key={i} d={"M" + x + " 0v274M0 " + y + "h500"} />;
        })}
      </g>
      <g className="cities">
        {cities.map(([lon, lat, ja, en, dx, dy], i) => {
          const [x, y] = coord(lon, lat);
          if (
            x < 37 ||
            x > 454 ||
            y < 22 ||
            y > 242 ||
            (scenario === 0 ? [3, 4, 6, 7] : [0, 2, 4, 5]).includes(i)
          )
            return null;
          const left = scenario === 1 && i === 1;
          return (
            <g key={en} transform={"translate(" + x + " " + y + ")"}>
              <circle r="3" />
              <text
                x={left ? -7 : dx}
                y={left ? 17 : dy}
                textAnchor={left || dx < 0 ? "end" : "start"}
              >
                {lang === "ja" ? ja : en}
              </text>
            </g>
          );
        })}
      </g>
      <g className="compass" transform="translate(472 29)">
        <text y="-4" textAnchor="middle">
          N
        </text>
        <path d="M0 1L7 21 0 16 -7 21Z" />
      </g>
    </svg>
  );
});
function Trace({
  points,
  scenario,
  seat,
  id,
}: {
  points: Point[];
  scenario: Scenario;
  seat: Seat;
  id: string;
}) {
  if (!points.length) return null;
  const xy = points.map(maps[scenario].track);
  const [cx, cy] = xy[xy.length - 1];
  const [px, py] = xy.at(-2) ?? [cx - 1, cy + 1];
  const rot =
    xy.length === 1
      ? scenario
        ? 134
        : 58
      : (Math.atan2(cy - py, cx - px) * 180) / Math.PI + 90;
  const source = seat === "source";
  return (
    <svg
      viewBox="0 0 500 274"
      className="trace"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      <polyline
        points={xy.map((p) => p.join(",")).join(" ")}
        stroke="currentColor"
        strokeDasharray={source ? undefined : "5 6"}
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
      {!source &&
        xy
          .slice(0, -1)
          .map(([x, y], i) => (
            <circle key={i} cx={x} cy={y} r="4.8" fill="currentColor" />
          ))}
      <g transform={"translate(" + cx + " " + cy + ")"}>
        <circle
          r="26"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="currentColor"
          fillOpacity=".13"
        />
        <circle
          className="pulse"
          r="26"
          stroke="currentColor"
          strokeWidth="1.3"
          fill="none"
        />
        <g
          transform={"rotate(" + rot + ")"}
          fill="currentColor"
          stroke="#182230"
          strokeWidth="1.35"
          strokeLinejoin="round"
        >
          <path d="M0-17Q3-15 3-4L15 4V7L3 4 2 11 7 14V16L0 15-7 16V14L-2 11-3 4-15 7V4L-3-4Q-3-15 0-17Z" />
        </g>
        <g
          className="trackLabel"
          transform={scenario ? "translate(33 12)" : "translate(29 24)"}
        >
          <path
            d={scenario ? "M-12-1 -3 6H2" : "M-14-10 -3 1H2"}
            stroke="currentColor"
            fill="none"
            strokeWidth="1.5"
          />
          <rect
            width="54"
            height="23"
            y="-5"
            rx="3"
            fill="#07121d"
            stroke="currentColor"
          />
          <text x="27" y="12" fill="currentColor" textAnchor="middle">
            {id}
          </text>
        </g>
      </g>
    </svg>
  );
}
function Desk({
  seat,
  points,
  scenario,
  id,
  rev,
  decided,
  proceed,
  selected,
}: {
  seat: Seat;
  points: Point[];
  scenario: Scenario;
  id: string;
  rev: number | null;
  decided: boolean;
  proceed: boolean;
  selected: Choice | null;
}) {
  const i = seats.indexOf(seat),
    title = [
      tr("発信元", "Source"),
      tr("あなたの席", "Your desk"),
      tr("判断する人", "Decision desk"),
    ][i];
  const description =
    i === 0
      ? tr("機体の現在位置", "Current position")
      : i === 1
        ? rev === null
          ? tr("受信待ち", "Waiting for report")
          : selected === "query"
            ? tr("最新版を照会", "Update requested")
            : selected === "relay"
              ? tr("手元の報告を転送", "Report forwarded")
              : tr("受け取った位置", "Last report received")
        : !decided
          ? tr("報告を待っています", "Waiting for report")
          : rev === null
            ? tr("期限までに届かず", "No report at deadline")
            : proceed
              ? tr("期限内に照合できた", "Verified at deadline")
              : tr("報告が古く照合できず", "Outdated at deadline");
  return (
    <article
      data-testid={"seat-" + seat}
      data-rev={rev ?? "none"}
      className={
        "desk " +
        seat +
        (decided && i === 2 ? (proceed ? " verified" : " missed") : "")
      }
    >
      <div className="desk-title">
        <span className="number">0{i + 1}</span>
        <h2>{title}</h2>
        <strong>{version(rev)}</strong>
      </div>
      <div className="map">
        <Terrain scenario={scenario} lang={language()} />
        <Trace points={points} scenario={scenario} id={id} seat={seat} />
        {!points.length && (
          <div className="no-track">
            <Glyph name={decided ? "x" : "time"} size={17} />
            {decided ? tr("報告なし", "No report") : tr("待機中", "Waiting")}
          </div>
        )}
      </div>
      <div className="desk-status">
        <i />
        {description}
      </div>
    </article>
  );
}
function App() {
  const lang = useSyncExternalStore(subscribeLanguage, language);
  const [scenario, switchCase] = useState<Scenario>(0),
    [choice, select] = useState<Choice | null>(null);
  const round = getRound(scenario, choice ?? "query");
  const { receivedAt: now, deadline, end } = round;
  const [time, seek] = useState(now),
    [running, play] = useState(false);
  const [tries, tried] = useState<Choice[]>([]);
  const [flight, run] = useState(0);
  const notice = useRef<HTMLDialogElement>(null);
  const at = time >= now ? choice : null;
  const decided = !!choice && time >= deadline;
  const frame = round.frame(time);
  const outcome = decided ? (round.proceed ? "proceed" : "hold") : "pending";
  const stop = choice ? end : now;
  const start = now - 6;
  const values = [frame.source, frame.received, frame.submitted];
  useLayoutEffect(() => {
    document.documentElement.lang = lang;
    document.title = tr(
      "JBMD2｜ひとつの機影、3つの画面",
      "JBMD2 · One aircraft, three screens",
    );
  }, [lang]);
  useEffect(() => {
    if (!running) return;
    let raf = 0,
      previous = performance.now(),
      cursor = time;
    function tick(t: number) {
      cursor = Math.min(
        stop,
        cursor + Math.min(0.2, Math.max(0, t - previous) / 1000),
      );
      previous = t;
      seek(Math.floor(cursor * 20) / 20);
      if (cursor >= stop) play(false);
      else raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running, flight, stop]);
  useEffect(() => {
    if (decided && choice && !tries.includes(choice))
      tried((prev) => (prev.includes(choice) ? prev : [...prev, choice]));
  }, [choice, decided, tries]);
  function reset(next: Scenario) {
    window.scrollTo(0, 0);
    play(false);
    select(null);
    tried([]);
    switchCase(next);
    seek(getRound(next, "relay").receivedAt);
  }
  function choose(next: Choice) {
    if (window.scrollY > 35) window.scrollTo(0, 0);
    select(next);
    const skip = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    seek(skip ? end : now);
    play(!skip);
    run((x) => x + 1);
  }
  function toggle() {
    if (running) {
      play(false);
      return;
    }
    if (time >= stop) seek(choice ? now : start);
    run((x) => x + 1);
    play(true);
  }
  const rquery = choice === "query";
  const late = round.replyAt !== null && round.replyAt > deadline;
  const heading = decided
    ? round.proceed
      ? tr("期限内に照合できた。", "Report verified.")
      : late
        ? time >= end
          ? tr("返事は2秒遅れ。", "Two seconds too late.")
          : tr("返事が間に合わなかった。", "The deadline passed.")
        : tr("報告が古かった。", "The report was out of date.")
    : at
      ? rquery
        ? tr("返事を待っています…", "Waiting for an update…")
        : tr("転送しています…", "Sending the report…")
      : tr("今すぐ送る？ 返事を待つ？", "Send now or wait?");
  const result = decided
    ? late
      ? time >= end
        ? tr(
            "締め切りは27秒。29秒に届いたのは、あなたがすでに持っていた第4版でした。",
            "The deadline was 00:27. The reply at 00:29 was the same v4 report you already had.",
          )
        : tr(
            "27秒の締め切りに、判断する人の画面には機体が映っていません。",
            "At 00:27, the decision desk had no report to verify.",
          )
      : !round.proceed
        ? tr(
            "転送した第3版は、47秒の締め切り時点で古くなっていました。発信元はすでに第4版です。",
            "You sent v3. At the 00:47 deadline the source had v4, so the decision desk couldn’t verify the position.",
          )
        : rquery
          ? tr(
              "あなたの手元は第3版のまま。判断する人には、締め切りの47秒に新しい第4版が届きました。",
              "The decision desk received v4 at 00:47, just in time. Your own screen still shows v3.",
            )
          : tr(
              "第4版は27秒の締め切りに間に合い、その時点の発信元の報告と一致しました。",
              "You sent v4. It reached the decision desk by 00:27 and matched the source at the deadline.",
            )
    : at
      ? rquery
        ? tr(
            "照会中は手元の報告が転送されません。",
            "Asking for an update leaves your current report at your desk.",
          )
        : tr(
            "判断する人は、締め切りの時点で発信元の報告と照合します。",
            "The decision desk will check your report against the source at the deadline.",
          )
      : time < now
        ? tr(
            "機体が動いても、新しい報告が届くまで、あなたの画面の位置は変わりません。",
            "The aircraft moves continuously. Your screen only changes when a new report arrives.",
          )
        : tr(
            "機体の位置を受信しました。手元の報告は第" +
              round.received +
              "版。判断の締め切りまで、あと1秒です。",
            "You have aircraft report v" +
              round.received +
              ". The decision desk has one second to verify the position.",
          );
  const tip =
    !decided && running
      ? tr("演習時計を再生中", "Clock running")
      : !decided && choice
        ? tr(
            "もう一度再生するか、選び直せます。",
            "Press play or choose again.",
          )
        : decided
          ? tries.length === 2
            ? scenario === 0
              ? tr(
                  "次の場面では、同じ選び方でどうなる？",
                  "Would the same choice work in the next case?",
                )
              : tr(
                  "鍵は、報告の新しさと返事が届く時刻です。",
                  "Both the report’s age and the reply time matter.",
                )
            : tr(
                "同じ場面でもう一方を試せます。",
                "Try the other choice with the same conditions.",
              )
          : tr(
              "選ぶまで時計は止まります。",
              "The clock pauses while you choose.",
            );
  return (
    <div
      className="wrap"
      data-testid="app"
      data-scenario={scenario}
      data-time={time}
      data-outcome={outcome}
      data-choice={choice ?? "none"}
    >
      <header>
        <div className="bounds nav">
          <Mark />
          <span className="tag">{tr("体験版", "Interactive demo")}</span>
          <div
            className="language"
            role="group"
            aria-label={tr("言語", "Language")}
          >
            {(["ja", "en"] as const).map((l) => (
              <button
                lang={l}
                key={l}
                data-testid={"language-" + l}
                aria-pressed={l === lang}
                onClick={() => setLanguage(l)}
              >
                {l === "ja" ? "日本語" : "EN"}
              </button>
            ))}
          </div>
          <GitLink compact />
        </div>
      </header>
      <main className="bounds">
        <div className="topline">
          <div
            className="caseSet"
            role="group"
            aria-label={tr("場面を選ぶ", "Select case")}
          >
            {([0, 1] as const).map((i) => (
              <button
                type="button"
                key={i}
                data-testid={"scenario-" + i}
                aria-pressed={scenario === i}
                onClick={() => reset(i)}
              >
                {tr("場面 ", "Case ")}0{i + 1}
              </button>
            ))}
          </div>
          <div className="topic">
            <i />
            {tr("防空演習", "Air defense exercise")}
            <span>/</span>
            {round.id}
          </div>
          <button
            className="reset"
            data-testid="reset"
            title={tr("この場面をやり直す", "Reset this case")}
            onClick={() => reset(scenario)}
          >
            <Glyph name="rotate" />
            {tr("やり直す", "Reset")}
          </button>
        </div>
        <div className="brief">
          <div aria-live="polite" aria-atomic="true">
            <h1>{heading}</h1>
            <p>{result}</p>
          </div>
          <aside>
            <span>{tr("判断の締め切り", "Decision deadline")}</span>
            <strong>{stamp(deadline)}</strong>
          </aside>
        </div>
        <section
          className="desks"
          aria-label={tr("3席の同期表示", "Three synchronized views")}
        >
          {seats.map((seat, i) => (
            <Desk
              key={seat}
              id={round.id}
              seat={seat}
              points={[frame.control, frame.receive, frame.review][i]}
              scenario={scenario}
              rev={values[i]}
              decided={decided}
              proceed={round.proceed}
              selected={at}
            />
          ))}
        </section>
        <section
          className="transport"
          aria-label={tr("演習時計", "Exercise clock")}
        >
          <button
            aria-label={running ? tr("停止", "Pause") : tr("再生", "Play")}
            onClick={toggle}
            data-testid="play"
            title={running ? tr("停止", "Pause") : tr("再生", "Play")}
          >
            <Glyph name={running ? "pause" : "play"} size={18} />
          </button>
          <div className="clock">
            {stamp(time)}
            <small>.{Math.floor(time * 10) % 10}</small>
          </div>
          <div className="scrub">
            <div className="ticks" aria-hidden="true" />
            <div className="rail">
              <div style={{ width: (100 * (time - start)) / 9 + "%" }} />
            </div>
            <input
              type="range"
              min={start}
              max={end}
              step=".05"
              value={time}
              data-testid="timeline"
              aria-label={tr("再生位置", "Replay time")}
              aria-valuetext={time.toFixed(2) + tr("秒", " seconds")}
              onChange={(e) => {
                play(false);
                seek(Math.min(stop, Number(e.target.value)));
              }}
            />
            {[start, now, deadline, end].map((t) => (
              <button
                key={t}
                className={"tick" + (t === deadline ? " deadline" : "")}
                style={{ left: (100 * (t - start)) / 9 + "%" }}
                disabled={t > stop}
                aria-label={stamp(t)}
                onClick={() => {
                  play(false);
                  seek(t);
                }}
              >
                {stamp(t)}
              </button>
            ))}
          </div>
        </section>
        <section className="action">
          <div className="choices">
            {(["relay", "query"] as const).map((key) => (
              <button
                className={"choice " + key}
                key={key}
                data-testid={key}
                onClick={() => choose(key)}
                aria-pressed={choice === key}
              >
                {key === "relay" ? (
                  <svg
                    width="21"
                    height="21"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.85"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2 10 22 2 14 22 10 14Z M10 14 22 2" />
                  </svg>
                ) : (
                  <Glyph name="history" size={22} />
                )}
                {key === "relay"
                  ? tr("今すぐ送る", "Send now")
                  : tr("最新版を待つ", "Request update")}
              </button>
            ))}
          </div>
          <div className="tip">
            {!decided && <Glyph name="time" size={15} />}
            {tip}
          </div>
          {decided && (
            <button className="next" onClick={() => reset(other(scenario))}>
              {scenario === 0
                ? tr("次の場面へ", "Next case")
                : tr("最初の場面へ", "First case")}
              <Arrow />
            </button>
          )}
        </section>
        {decided && (
          <section className="verdict">
            <div>
              <h2>{tr("同じ場面、2つの結果", "Same case, two outcomes")}</h2>
              <p>
                {tr(
                  "判断の時点で発信元と一致した報告だけを採用します。",
                  "The decision desk accepts only a report that matches the source at the deadline.",
                )}
              </p>
            </div>
            <div className="compare">
              {(["relay", "query"] as const).map((k) => {
                const r = getRound(scenario, k);
                const shown = tries.includes(k) || choice === k;
                return (
                  <button key={k} onClick={() => choose(k)}>
                    <span>
                      {k === "relay"
                        ? tr("転送", "Send now")
                        : tr("照会", "Request update")}
                    </span>
                    <b className={shown ? (r.proceed ? "ok" : "failed") : ""}>
                      {!shown
                        ? tr("試す", "Try it")
                        : r.proceed
                          ? tr("一致", "Verified")
                          : r.submitted === null
                            ? tr("未着", "Missing")
                            : tr("旧版", "Outdated")}
                    </b>
                    <Arrow />
                  </button>
                );
              })}
            </div>
            <GitLink />
          </section>
        )}
      </main>
      <footer className="bounds">
        <span>
          {tr(
            "架空の演習です。実際の運用データは使っていません。",
            "Fictional exercise. All tracks and messages are simulated.",
          )}
        </span>
        <a
          href="https://maps.gsi.go.jp/development/ichiran.html"
          target="_blank"
          rel="noopener"
        >
          {tr(
            "国土地理院「白地図」「陰影起伏図」を加工",
            "Adapted from GSI Japan blank and hillshade maps",
          )}{" "}
          ↗
        </a>
        <button onClick={() => notice.current?.showModal()}>
          {tr("ライセンス", "Licenses")}
        </button>
      </footer>
      <dialog aria-labelledby="notice-heading" ref={notice}>
        <div>
          <h2 id="notice-heading">{tr("ライセンス", "Licenses")}</h2>
          <button
            aria-label={tr("閉じる", "Close")}
            onClick={() => notice.current?.close()}
          >
            <Glyph name="x" size={22} />
          </button>
        </div>
        <a
          href={repo + "/blob/main/THIRD_PARTY.md"}
          target="_blank"
          rel="noopener"
        >
          {tr("データと地図の出典", "Map sources and data credits")} ↗
        </a>
        <pre>{__NOTICES__}</pre>
      </dialog>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
