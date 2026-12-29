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
    [msg, notify] = useState(""),
    [until, limit] = useState(0),
    [now, tick] = useState(Date.now),
    [at, hover] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef(0);
  const [open, show] = useState(false);
  async function load(update: boolean) {
    const seq = ++request.current;
    wait(true);
    notify("");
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
      if (seq === request.current)
        notify("統制席に接続できません。接続を確認してください。");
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
    !!msg ||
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
        aria-label="宇宙天気"
        title="NOAA 宇宙天気"
        onClick={() => {
          tick(Date.now());
          show(true);
          dialog.current?.showModal();
          if (!busy) void load(false);
        }}
      >
        <Glyph name="weather" size={18} />
        <span>宇宙天気</span>
        {latest && (
          <code className={stale ? "old" : ""}>
            Kp {latest.kp.toFixed(2)}
            {stale ? " *" : ""}
          </code>
        )}
      </button>
      <dialog
        ref={dialog}
        aria-label="宇宙天気"
        className="space-modal"
        onClose={() => show(false)}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <div>
          <div className="space-title">
            <Glyph name="weather" size={20} />
            宇宙天気 <small>NOAA / SWPC</small>
            <span className="filler" />
            <button
              aria-label="宇宙天気を閉じる"
              onClick={() => dialog.current?.close()}
            >
              <Glyph name="x" />
            </button>
          </div>
          <section>
            <small>地磁気の乱れ　／　惑星K指数</small>
            <div className="space-value">
              Kp {latest ? latest.kp.toFixed(2) : "—"}{" "}
              <span aria-live="polite" className={stale ? "old" : ""}>
                {busy
                  ? "確認中"
                  : latest
                    ? stale
                      ? "過去の記録"
                      : "取得済み"
                    : "未取得"}
              </span>
            </div>
            {latest && data?.fetchedAt ? (
              <>
                <p>最新区間の開始　{iso(latest.time)} UTC</p>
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
                    aria-label="3時間ごとのKp"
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
                            (v ? "Kp " + v.kp : "欠測")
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
                      (entries.has(at) ? "Kp " + entries.get(at)!.kp : "欠測")
                    : "直近72時間　／　3時間ごとの推定値"}
                </p>
                <p>取得日時　{iso(data.fetchedAt)} UTC</p>
              </>
            ) : (
              <p>
                地球全体の地磁気活動を0〜9で示す指標です。最新の公開データから、3時間ごとの値を最大72時間分表示します。
              </p>
            )}
            {(msg || data?.error) && (
              <p role="alert">
                {msg || data?.error}
                {latest ? "　前回の取得結果を表示しています。" : ""}
              </p>
            )}
            <p>
              「データを取得」を押すとNOAAに接続します。演習内容は送信されず、演習の計算にも影響しません。
            </p>
            <div className="space-source">
              <a
                target="_blank"
                rel="noreferrer"
                href="https://www.spaceweather.gov/products/planetary-k-index"
              >
                NOAA SWPC 公開データ ↗
              </a>
              <button
                className="primary"
                disabled={busy || remain > 0}
                onClick={() => void load(true)}
              >
                <Glyph name="rotate" />
                {busy
                  ? "確認中"
                  : remain
                    ? remain + "秒後に再取得"
                    : "データを取得"}
              </button>
            </div>
          </section>
        </div>
      </dialog>
    </>
  );
}
