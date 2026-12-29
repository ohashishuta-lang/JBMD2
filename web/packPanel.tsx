import React, { useRef, useState } from "react";
import { Glyph } from "./icons";
import { eventLabels, profiles, type Session } from "./team";
import { packExamples, packJSON, packLimit, readPack } from "./packs";
import "./packs.css";

function savePack(session: Session) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([packJSON(session)], { type: "application/json" }),
  );
  a.download = `JBMD2-scenario-${session.profile}-${session.seed}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function Conditions({ setup }: { setup: Session }) {
  return (
    <div className="tp-conditions">
      <strong>{profiles[setup.profile].label}</strong>
      <span>シード {setup.seed}</span>
      {setup.events?.length ? (
        setup.events.map((e) => (
          <span key={e.round}>
            <b>0{e.round + 1}</b> {eventLabels[e.kind]}
          </span>
        ))
      ) : (
        <span>教官イベントなし</span>
      )}
    </div>
  );
}

export function PackPanel({
  session,
  onLoad,
}: {
  session: Session;
  onLoad: (s: Session) => void;
}) {
  const container = useRef<HTMLDetailsElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{
    title: string;
    setup: Session;
  } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const overwrite = session.actions.length > 0;
  async function inspect(file: File) {
    setBusy(true);
    setPreview(null);
    setError("");
    try {
      if (file.size > packLimit)
        throw Error("4 KB 以内のパックを選んでください。");
      const setup = readPack(await file.text());
      setPreview({ title: "読み込んだパック", setup });
    } catch (e) {
      setError(e instanceof Error ? e.message : "ファイルを開けません。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="tp-packs" ref={container}>
      <summary>
        <Glyph name="layers" />
        シナリオパック
        <small>保存・読込</small>
        <Glyph name="down" size={14} />
      </summary>
      <div className="tp-content">
        <div className="tp-actions">
          <button disabled={session.legacy} onClick={() => savePack(session)}>
            パックを保存
          </button>
          <button disabled={busy} onClick={() => input.current?.click()}>
            <Glyph name="file" />
            パックを読み込む
          </button>
          <input
            ref={input}
            hidden
            aria-label="シナリオパックJSON"
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void inspect(file);
            }}
          />
        </div>
        {session.legacy ? (
          <p>旧版の記録ではパックを保存できません。</p>
        ) : (
          <>
            <Conditions setup={session} />
            <p>
              現在の通信条件・シード・教官イベントを JSON
              に保存します。判断や結果は含みません。GitHub
              で共有する場合は、保存したパックを手動で追加してください。
            </p>
          </>
        )}
        <div className="tp-actions tp-examples">
          <b>演習例</b>
          {packExamples.map(({ id, title, setup }) => (
            <button
              key={id}
              disabled={busy}
              aria-pressed={preview?.title === title}
              onClick={() => {
                setError("");
                setPreview({ title, setup: readPack(packJSON(setup)) });
              }}
            >
              {title}
            </button>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        {preview && (
          <div className="tp-preview" aria-live="polite">
            <b>{preview.title}</b>
            <Conditions setup={preview.setup} />
            {preview.title === "照会の比較" && (
              <p>
                各場面で「最新版を照会」を選び、回答の届き方を比べてください。
              </p>
            )}
            {overwrite && (
              <p className="tp-warning">
                表示中の記録（{session.actions.length} / 6
                手）を置き換えます。必要な記録は先に保存してください。
              </p>
            )}
            <div className="tp-actions">
              <button
                className="primary"
                onClick={() => {
                  onLoad(preview.setup);
                  setPreview(null);
                  if (container.current) {
                    container.current.open = false;
                    container.current.querySelector("summary")?.focus();
                  }
                }}
              >
                {overwrite ? "記録を置き換えて開始" : "この条件で開始"}
                <Glyph name="go" size={13} />
              </button>
              <button onClick={() => setPreview(null)}>キャンセル</button>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
