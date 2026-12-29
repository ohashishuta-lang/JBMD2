import { tr } from "./i18n.ts";
import { LanguageSwitch } from "./LanguageSwitch";
import { Mark } from "./icons";
import React, { useState, useEffect, useRef, useCallback } from "react";
import { validate, stopAt, type Config } from "./experiment";
export type PublicState = { time: number; speed: number; config: Config };
type Info = { active: boolean; url: string; lan: boolean; remaining: number };
type Entry = PublicState & { seq: number; age: number };
const statusMessages = {
  unreachable: () =>
    tr(
      "配信状態を取得できません。接続を確認してください。",
      "Could not check sharing status. Check your connection.",
    ),
  ended: () => tr("配信が終了しました。", "Sharing has ended."),
  retrying: () =>
    tr("配信の更新に失敗。再接続中です。", "Update failed. Reconnecting…"),
  changed: () =>
    tr(
      "配信状態が変わりました。接続を確認してください。",
      "Sharing status changed. Check your connection.",
    ),
  copy: () =>
    tr(
      "表示されたコードを選択してコピーしてください。",
      "Select and copy the code shown above.",
    ),
  waiting: () =>
    tr(
      "統制席の再生データを待っています。",
      "Waiting for playback data from the control desk.",
    ),
  stalled: () =>
    tr(
      "統制席の更新が止まっています。",
      "The control desk has stopped sending updates.",
    ),
  expired: () =>
    tr(
      "コードが無効か、配信が終了しました。",
      "Invalid code or sharing has ended.",
    ),
  disconnected: () =>
    tr(
      "接続が切れました。再接続しています。",
      "Connection lost. Reconnecting…",
    ),
};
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
    [error, notice] = useState<keyof typeof statusMessages | "">("");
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
      notice("unreachable");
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
        notice("ended");
      } else notice("retrying");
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
      notice("changed");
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
              ? tr("配信中", "Sharing")
              : tr("配信休止中", "Paused")
            : tr("配信あり", "Shared")
          : tr("閲覧共有", "Share view")}
      </button>
      {expanded && (
        <div className="lf-pop">
          <div className="lf-flex">
            <b>{tr("閲覧席への配信", "Share with viewers")}</b>
            <button
              onClick={() => open(false)}
              aria-label={tr("共有を閉じる", "Close sharing panel")}
            >
              {tr("閉じる", "Close")}
            </button>
          </div>
          {info && (
            <>
              <p>
                {info.lan
                  ? tr(
                      "隔離LAN用の閲覧ポートです。通信は暗号化されません。信頼できる閉じたネットワークでのみ利用してください。",
                      "This viewer port is for an isolated LAN. Traffic is unencrypted. Use only on a trusted, isolated network.",
                    )
                  : tr(
                      "このMac内で閲覧席を試せます。別PCへの配信は起動時にのみ有効化できます。",
                      "Try the viewer on this computer. Sharing with other computers must be enabled at startup.",
                    )}
              </p>
              <p>
                {tr(
                  "共有するのは物理演習の数値条件と再生時計です。演習名や保存履歴は送信しません。別画面に移ると時計は一時停止し、配信は継続します。15分または更新停止から30秒で終了します。",
                  "Viewers receive Flight lab settings and the playback clock. Exercise names and saved history stay private. Switching panels pauses playback but keeps sharing active. Sharing ends after 15 minutes or 30 seconds without updates.",
                )}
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
                              notice("copy");
                            }
                          }}
                        >
                          {copied
                            ? tr("コピー済", "Copied")
                            : tr("コピー", "Copy")}
                        </button>
                      </div>
                      <p>
                        {tr(
                          "閲覧コードを別に入力してください。残り約 ",
                          "Enter the code separately. About ",
                        )}
                        {Math.ceil(info.remaining / 60)}
                        {tr(" 分", " min remaining.")}
                      </p>
                    </>
                  ) : (
                    <p>
                      {tr(
                        "別の画面から開始された配信です。ここではコードを再発行できません。",
                        "Sharing started in another window. You cannot reissue the code here.",
                      )}
                    </p>
                  )}
                </>
              )}
              <button className="primary" disabled={busy} onClick={change}>
                {info.active
                  ? tr("配信を停止", "Stop sharing")
                  : tr("配信を開始", "Start sharing")}
              </button>
            </>
          )}
          {error && <p role="alert">{statusMessages[error]()}</p>}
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
    [error, notify] = useState<keyof typeof statusMessages | "">("");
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
          notify("waiting");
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
            notify("stalled");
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
          notify("expired");
          join("");
          return;
        }
        notify("disconnected");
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
          <b>{tr("閲覧席", "Viewer")}</b>
          <span className="filler" />
          <LanguageSwitch />
          {key && (
            <button
              onClick={() => {
                join("");
                setState(null);
                notify("");
              }}
            >
              {tr("退出", "Leave")}
            </button>
          )}
        </div>
      </header>
      <main className="page-mirror">
        {error && <p role="status">{statusMessages[error]()}</p>}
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
            <h1>{tr("演習に参加", "Join exercise")}</h1>
            <p>
              {tr(
                "統制席の「閲覧共有」に表示されたコードを入力してください。",
                "Enter the code shown under Share view at the control desk.",
              )}
            </p>
            <label>
              {tr("閲覧コード", "Viewer code")}
              <input
                autoComplete="off"
                spellCheck={false}
                maxLength={32}
                value={input}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <button className="primary" disabled={!input.trim()}>
              {tr("閲覧を開始", "Start viewing")}
            </button>
          </form>
        ) : state ? (
          children(state)
        ) : !error ? (
          <p>{tr("配信を確認しています…", "Checking connection…")}</p>
        ) : null}
      </main>
    </>
  );
}
