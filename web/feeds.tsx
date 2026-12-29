import { serverText, tr } from "./i18n.ts";
import React, { useState, useEffect, useRef } from "react";
import { Glyph } from "./icons";
type Sample = { time: string; kp: number };
type Space = {
  status: "empty" | "ok" | "error";
  points: Sample[];
  observedAt: string | null;
  fetchedAt: string | null;
  stale: boolean;
  retryAfter: number;
  error: string | null;
};
const iso = (s: string) => s.slice(0, 16).replace("T", " ");
export function UtcClock() {
  const [clock, set] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => set(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <time className="utctime" dateTime={clock.toISOString()}>
      {clock.toISOString().slice(11, 19)} <span>UTC</span>
    </time>
  );
}
export function SpaceWeather() {
  const [data, set] = useState<Space>(),
    [busy, wait] = useState(false),
    [offline, setOffline] = useState(false),
    [until, limit] = useState(0),
    [now, tick] = useState(Date.now),
    [at, hover] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);
  const [open, show] = useState(false);
  async function load(update: boolean) {
    const seq = ++request.current;
    wait(true);
    setOffline(false);
    try {
      const r = await fetch("/api/space", {
        signal: AbortSignal.timeout(9000),
        cache: "no-store",
        ...(update
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json", "X-JBMD": "1" },
              body: "{}",
            }
          : {}),
      });
      if (!r.ok) throw Error();
      const v: Space = await r.json();
      if (seq !== request.current) return;
      set(v);
      limit(Date.now() + v.retryAfter * 1000);
      hover(null);
    } catch {
      if (seq === request.current) setOffline(true);
    } finally {
      if (seq === request.current) wait(false);
    }
  }
  useEffect(() => {
    void load(false);
    const t = setInterval(() => tick(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open]);
  const latest = data?.points.at(-1);
  const stale =
    offline ||
    data?.stale ||
    !latest ||
    now - Date.parse(latest.time) >= 21600000;
  const entries = new Map(data?.points.map((p) => [Date.parse(p.time), p]));
  const bins = latest
    ? Array.from(
        { length: 24 },
        (_, k) => Date.parse(latest.time) - (23 - k) * 10800000,
      )
    : [];
  const remain = Math.max(0, Math.ceil((until - now) / 1000));
  return (
    <>
      <button
        className="space-button"
        aria-label={tr("宇宙天気", "Space weather")}
        title={tr("NOAA 宇宙天気", "NOAA space weather")}
        onClick={() => {
          tick(Date.now());
          show(true);
          dialog.current?.showModal();
          if (!busy) void load(false);
        }}
      >
        <Glyph name="weather" size={18} />
        <span>{tr("宇宙天気", "Space weather")}</span>
        {latest && (
          <code className={stale ? "old" : ""}>
            Kp {latest.kp.toFixed(2)}
            {stale ? " *" : ""}
          </code>
        )}
      </button>
      <dialog
        ref={dialog}
        aria-label={tr("宇宙天気", "Space weather")}
        className="space-modal"
        onClose={() => show(false)}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <div>
          <div className="space-title">
            <Glyph name="weather" size={20} />
            {tr("宇宙天気", "Space weather")} <small>NOAA / SWPC</small>
            <span className="filler" />
            <button
              aria-label={tr("宇宙天気を閉じる", "Close space weather")}
              onClick={() => dialog.current?.close()}
            >
              <Glyph name="x" />
            </button>
          </div>
          <section>
            <small>
              {tr(
                "地磁気の乱れ　／　惑星K指数",
                "Geomagnetic activity / Planetary K index",
              )}
            </small>
            <div className="space-value">
              Kp {latest ? latest.kp.toFixed(2) : "—"}{" "}
              <span aria-live="polite" className={stale ? "old" : ""}>
                {busy
                  ? tr("確認中", "Checking")
                  : latest
                    ? stale
                      ? tr("過去の記録", "Outdated")
                      : tr("取得済み", "Updated")
                    : tr("未取得", "No data")}
              </span>
            </div>
            {latest && data?.fetchedAt ? (
              <>
                <p>
                  {tr("最新区間の開始", "Latest interval starts ·")}　
                  {iso(latest.time)} UTC
                </p>
                <div className="axis-box">
                  <div aria-hidden="true">
                    <span>9</span>
                    <span>6</span>
                    <span>3</span>
                    <span>0</span>
                  </div>
                  <div
                    className="space-chart"
                    onMouseLeave={() => hover(null)}
                    aria-label={tr("3時間ごとのKp", "Kp at 3-hour intervals")}
                  >
                    {bins.map((ts) => {
                      const v = entries.get(ts);
                      return (
                        <button
                          key={ts}
                          onFocus={() => hover(ts)}
                          onBlur={() => hover(null)}
                          onMouseEnter={() => hover(ts)}
                          onClick={() => hover(ts)}
                          aria-label={
                            iso(new Date(ts).toISOString()) +
                            " UTC　" +
                            (v ? "Kp " + v.kp : tr("欠測", "No reading"))
                          }
                          aria-pressed={ts === at}
                        >
                          <i
                            style={{
                              height: v
                                ? Math.max(1, (v.kp / 9) * 100) + "%"
                                : 0,
                            }}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
                <p className="space-axis">
                  {at !== null
                    ? iso(new Date(at).toISOString()) +
                      " UTC　" +
                      (entries.has(at)
                        ? "Kp " + entries.get(at)!.kp
                        : tr("欠測", "No reading"))
                    : tr(
                        "直近72時間　／　3時間ごとの推定値",
                        "Last 72 hours · 3-hour estimates",
                      )}
                </p>
                <p>
                  {tr("取得日時", "Retrieved ·")}　{iso(data.fetchedAt)} UTC
                </p>
              </>
            ) : (
              <p>
                {tr(
                  "地球全体の地磁気活動を0〜9で示す指標です。最新の公開データから、3時間ごとの値を最大72時間分表示します。",
                  "Kp measures global geomagnetic activity from 0 to 9. The chart shows up to 72 hours of readings in three-hour intervals.",
                )}
              </p>
            )}
            {(offline || data?.error) && (
              <p role="alert">
                {offline
                  ? tr(
                      "統制席に接続できません。接続を確認してください。",
                      "Cannot reach the control desk. Check your connection.",
                    )
                  : serverText(data?.error ?? "")}
                {latest
                  ? tr(
                      "　前回の取得結果を表示しています。",
                      " Showing the last available data.",
                    )
                  : ""}
              </p>
            )}
            <p>
              {tr(
                "「データを取得」を押すとNOAAに接続します。演習内容は送信されず、演習の計算にも影響しません。",
                "“Fetch data” contacts NOAA. Exercise data stays on this computer and the readings do not affect the simulation.",
              )}
            </p>
            <div className="space-source">
              <a
                target="_blank"
                rel="noreferrer"
                href="https://www.spaceweather.gov/products/planetary-k-index"
              >
                {tr("NOAA SWPC 公開データ ↗", "NOAA SWPC data ↗")}
              </a>
              <button
                className="primary"
                disabled={busy || remain > 0}
                onClick={() => void load(true)}
              >
                <Glyph name="rotate" />
                {busy
                  ? tr("確認中", "Checking")
                  : remain
                    ? tr(`${remain}秒後に再取得`, `Retry in ${remain}s`)
                    : tr("データを取得", "Fetch data")}
              </button>
            </div>
          </section>
        </div>
      </dialog>
    </>
  );
}
