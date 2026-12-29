import { Mark } from "./icons";
import React, { useState, useEffect, useRef, useCallback } from "react";
import { validate, stopAt, type Config } from "./experiment";
export type PublicState = { time: number; speed: number; config: Config };
type Info = { active: boolean; url: string; lan: boolean; remaining: number };
type Entry = PublicState & { seq: number; age: number };
async function request<T>(
  path: string,
  post?: unknown,
  key?: string,
  signal?: AbortSignal,
): Promise<T> {
  const h: Record<string, string> = {};
  if (post) {
    h["Content-Type"] = "application/json";
    h["X-JBMD"] = "1";
  }
  if (key) h["X-Viewer-Key"] = key;
  const r = await fetch("/api/" + path, {
    method: post ? "POST" : "GET",
    headers: h,
    body: post ? JSON.stringify(post) : undefined,
    cache: "no-store",
    signal,
  });
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}
export function Share({
  state,
  enabled,
  restart,
}: {
  state: PublicState;
  enabled: boolean;
  restart: number;
}) {
  const [info, update] = useState<Info | null>(null),
    [expanded, open] = useState(false),
    [error, notice] = useState("");
  const [session, setSession] = useState({ key: "", publisher: "" }),
    [busy, setBusy] = useState(false),
    [copied, copy] = useState(false);
  const { key, publisher } = session;
  const ticket = useRef(0),
    pending = useRef(false);
  const seq = useRef(0),
    current = useRef(state),
    last = useRef(0);
  current.current = state;
  const refresh = useCallback(async () => {
    if (pending.current) return;
    const i = ++ticket.current;
    try {
      const s = await request<Info>("share");
      if (i !== ticket.current) return;
      update(s);
      if (!s.active) setSession({ key: "", publisher: "" });
    } catch {
      notice("配信状態を取得できません。接続を確認してください。");
    }
  }, []);
  useEffect(() => {
    if (!enabled) {
      open(false);
      return;
    }
    refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [enabled, refresh]);
  const send = useCallback(async () => {
    if (!publisher) return;
    last.current = current.current.time;
    const n = ++seq.current;
    try {
      await request("share/update", { ...current.current, seq: n }, publisher);
      if (n === seq.current) notice("");
    } catch (e) {
      if (n !== seq.current) return;
      if (String(e) === "Error: 403") {
        setSession({ key: "", publisher: "" });
        void refresh();
        notice("配信が終了しました。");
      } else notice("配信の更新に失敗。再接続中です。");
    }
  }, [publisher, refresh]);
  useEffect(() => {
    if (!key) return;
    void send();
    const t = setInterval(send, state.speed ? 1000 : 3000);
    return () => clearInterval(t);
  }, [state.config, state.speed, key, enabled, send, restart]);
  useEffect(() => {
    if (key && enabled && !state.speed && last.current !== state.time)
      void send();
  }, [state.time, enabled, key, state.speed, send]);
  useEffect(() => {
    if (!key) return;
    // Stop only the session we own on closing the controlling page.
    const end = () => {
      void fetch("/api/share/stop", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-JBMD": "1",
          "X-Viewer-Key": publisher,
        },
        body: "{}",
        keepalive: true,
      }).catch(() => {});
    };
    window.addEventListener("pagehide", end);
    return () => window.removeEventListener("pagehide", end);
  }, [key, publisher]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!expanded) return;
    function outside(e: PointerEvent) {
      if (!box.current?.contains(e.target as Node)) open(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") open(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [expanded]);
  async function change() {
    if (!info || pending.current) return;
    pending.current = true;
    ticket.current++;
    seq.current++;
    setBusy(true);
    notice("");
    copy(false);
    try {
      if (info.active) {
        const s = await request<Info>("share/stop", {}, publisher);
        setSession({ key: "", publisher: "" });
        update(s);
      } else {
        const s = await request<Info & { key: string; publisher: string }>(
          "share/start",
          {},
        );
        const { key: secret, publisher: writer, ...status } = s;
        seq.current = 0;
        setSession({ key: secret, publisher: writer });
        update(status);
      }
    } catch {
      notice("配信状態が変わりました。接続を確認してください。");
      void refresh();
    } finally {
      pending.current = false;
      setBusy(false);
      void refresh();
    }
  }
  return (
    <div ref={box} className="lf-sharing">
      <button
        aria-expanded={expanded}
        className={info?.active ? "lf-on" : ""}
        onClick={() => {
          open(!expanded);
          copy(false);
          void refresh();
        }}
      >
        <svg
          viewBox="0 0 24 24"
          width="17"
          height="17"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          <path d="M3 7V4h18v15h-5M2 11a9 9 0 0 1 9 9M2 15a5 5 0 0 1 5 5" />
          <circle cx="3" cy="19" r="1" />
        </svg>
        {info?.active
          ? key
            ? enabled
              ? "配信中"
              : "配信休止中"
            : "配信あり"
          : "閲覧共有"}
      </button>
      {expanded && (
        <div className="lf-pop">
          <div className="lf-flex">
            <b>閲覧席への配信</b>
            <button onClick={() => open(false)} aria-label="共有を閉じる">
              閉じる
            </button>
          </div>
          {info && (
            <>
              <p>
                {info.lan
                  ? "隔離LAN用の閲覧ポートです。通信は暗号化されません。信頼できる閉じたネットワークでのみ利用してください。"
                  : "このMac内で閲覧席を試せます。別PCへの配信は起動時にのみ有効化できます。"}
              </p>
              <p>
                共有するのは物理演習の数値条件と再生時計です。演習名や保存履歴は送信しません。別画面に移ると時計は一時停止し、配信は継続します。15分または更新停止から30秒で終了します。
              </p>
              {info.active && (
                <>
                  <a href={info.url} target="_blank" rel="noreferrer">
                    {info.url} ↗
                  </a>
                  {key ? (
                    <>
                      <div className="lf-access">
                        <code>{key}</code>
                        <button
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(key);
                              copy(true);
                            } catch {
                              notice(
                                "表示されたコードを選択してコピーしてください。",
                              );
                            }
                          }}
                        >
                          {copied ? "コピー済" : "コピー"}
                        </button>
                      </div>
                      <p>
                        閲覧コードを別に入力してください。残り約{" "}
                        {Math.ceil(info.remaining / 60)} 分
                      </p>
                    </>
                  ) : (
                    <p>
                      別の画面から開始された配信です。ここではコードを再発行できません。
                    </p>
                  )}
                </>
              )}
              <button className="primary" disabled={busy} onClick={change}>
                {info.active ? "配信を停止" : "配信を開始"}
              </button>
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}

export function Watch({
  children,
}: {
  children: (s: PublicState) => React.ReactNode;
}) {
  const [key, join] = useState(""),
    [input, edit] = useState(""),
    [error, notify] = useState("");
  const [state, setState] = useState<PublicState | null>(null);
  useEffect(() => {
    if (!key) return;
    const abort = new AbortController();
    let timer = 0,
      raf = 0,
      received = 0,
      cursor = 0,
      seq = 0,
      last: Config | null = null;
    function invalidate() {
      cancelAnimationFrame(raf);
      setState(null);
    }
    async function poll() {
      try {
        const value = await request<Entry | { waiting: true }>(
          "watch",
          undefined,
          key,
          AbortSignal.any([abort.signal, AbortSignal.timeout(3500)]),
        );
        if (abort.signal.aborted) return;
        if ("waiting" in value) {
          invalidate();
          notify("統制席の再生データを待っています。");
        } else if (value.seq >= seq) {
          if (
            !Number.isFinite(value.age) ||
            value.age < 0 ||
            !Number.isFinite(value.time) ||
            ![0, 0.5, 1, 2, 4, 8].includes(value.speed)
          )
            throw Error("format");
          const cfg = validate(value.config);
          if (!last || JSON.stringify(last) !== JSON.stringify(cfg)) last = cfg;
          const config = last;
          cancelAnimationFrame(raf);
          if (value.age > 6) {
            invalidate();
            notify("統制席の更新が止まっています。");
          } else {
            notify("");
            seq = value.seq;
            received = performance.now();
            cursor = value.time + value.age * value.speed;
            const animate = (now: number) => {
              const time = stopAt(
                cursor + (Math.max(0, now - received) * value.speed) / 1000,
                config.duration,
              );
              setState({ config, time, speed: value.speed });
              if (value.speed && time < config.duration)
                raf = requestAnimationFrame(animate);
            };
            animate(received);
          }
        }
      } catch (e) {
        if (abort.signal.aborted) return;
        invalidate();
        if (["Error: 403", "Error: 401"].includes(String(e))) {
          notify("コードが無効か、配信が終了しました。");
          join("");
          return;
        }
        notify("接続が切れました。再接続しています。");
      }
      if (!abort.signal.aborted) timer = window.setTimeout(poll, 850);
    }
    void poll();
    return () => {
      abort.abort();
      clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [key]);
  return (
    <>
      <header>
        <div className="bar">
          <Mark />
          <b>閲覧席</b>
          <span className="filler" />
          {key && (
            <button
              onClick={() => {
                join("");
                setState(null);
                notify("");
              }}
            >
              退出
            </button>
          )}
        </div>
      </header>
      <main className="page-mirror">
        {error && <p role="status">{error}</p>}
        {!key ? (
          <form
            className="lf-join"
            onSubmit={(e) => {
              e.preventDefault();
              join(input.trim());
              edit("");
              notify("");
            }}
          >
            <h1>演習に参加</h1>
            <p>統制席の「閲覧共有」に表示されたコードを入力してください。</p>
            <label>
              閲覧コード
              <input
                autoComplete="off"
                spellCheck={false}
                maxLength={32}
                value={input}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <button className="primary" disabled={!input.trim()}>
              閲覧を開始
            </button>
          </form>
        ) : state ? (
          children(state)
        ) : !error ? (
          <p>配信を確認しています…</p>
        ) : null}
      </main>
    </>
  );
}
