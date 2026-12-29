import { language, tr } from "./i18n.ts";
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
      <span>
        {tr("シード", "Seed")} {setup.seed}
      </span>
      {setup.events?.length ? (
        setup.events.map((e) => (
          <span key={e.round}>
            <b>0{e.round + 1}</b> {eventLabels[e.kind]}
          </span>
        ))
      ) : (
        <span>{tr("教官イベントなし", "No instructor events")}</span>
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
    id?: string;
    setup: Session;
  } | null>(null);
  const [error, setError] = useState<{ lang: string; text: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const overwrite = session.actions.length > 0;
  async function inspect(file: File) {
    setBusy(true);
    setPreview(null);
    setError(null);
    try {
      if (file.size > packLimit)
        throw Error(
          tr(
            "4 KB 以内のパックを選んでください。",
            "Choose a pack no larger than 4 KB.",
          ),
        );
      const setup = readPack(await file.text());
      setPreview({ setup });
    } catch (e) {
      setError({
        lang: language(),
        text:
          e instanceof Error
            ? e.message
            : tr("ファイルを開けません。", "Cannot open file."),
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="tp-packs" ref={container}>
      <summary>
        <Glyph name="layers" />
        {tr("シナリオパック", "Scenario packs")}
        <small>{tr("保存・読込", "Save / load")}</small>
        <Glyph name="down" size={14} />
      </summary>
      <div className="tp-content">
        <div className="tp-actions">
          <button disabled={session.legacy} onClick={() => savePack(session)}>
            {tr("パックを保存", "Save pack")}
          </button>
          <button disabled={busy} onClick={() => input.current?.click()}>
            <Glyph name="file" />
            {tr("パックを読み込む", "Load pack")}
          </button>
          <input
            ref={input}
            hidden
            aria-label={tr("シナリオパックJSON", "Scenario pack JSON")}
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
          <p>
            {tr(
              "旧版の記録ではパックを保存できません。",
              "Cannot save a pack from a legacy record.",
            )}
          </p>
        ) : (
          <>
            <Conditions setup={session} />
            <p>
              {tr(
                "現在の通信条件・シード・教官イベントを JSON に保存します。判断や結果は含みません。GitHub で共有する場合は、保存したパックを手動で追加してください。",
                "The JSON file includes the channel settings, seed and instructor events. It excludes your decisions and results. To share it on GitHub, upload the pack yourself.",
              )}
            </p>
          </>
        )}
        <div className="tp-actions tp-examples">
          <b>{tr("演習例", "Examples")}</b>
          {packExamples.map(({ id, title, setup }) => (
            <button
              key={id}
              disabled={busy}
              aria-pressed={preview?.id === id}
              onClick={() => {
                setError(null);
                setPreview({ id, setup: readPack(packJSON(setup)) });
              }}
            >
              {title}
            </button>
          ))}
        </div>
        {error && (
          <p role="alert">
            {error.lang === language()
              ? error.text
              : tr(
                  "パックを読み込めません。形式と内容を確認してください。",
                  "Cannot open pack. Check the file format and contents.",
                )}
          </p>
        )}
        {preview && (
          <div className="tp-preview" aria-live="polite">
            <b>
              {packExamples.find((pack) => pack.id === preview.id)?.title ??
                tr("読み込んだパック", "Imported pack")}
            </b>
            <Conditions setup={preview.setup} />
            {preview.id === "query-drill" && (
              <p>
                {tr(
                  "各場面で「最新版を照会」を選び、回答の届き方を比べてください。",
                  "Choose “Request update” in each round to compare how the replies arrive.",
                )}
              </p>
            )}
            {overwrite && (
              <p className="tp-warning">
                {tr(
                  `表示中の記録（${session.actions.length} / 6 手）を置き換えます。必要な記録は先に保存してください。`,
                  `This replaces your current record (${session.actions.length} of 6 steps). Save it first if you want to keep it.`,
                )}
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
                {overwrite
                  ? tr("記録を置き換えて開始", "Replace record and start")
                  : tr("この条件で開始", "Start exercise")}
                <Glyph name="go" size={13} />
              </button>
              <button onClick={() => setPreview(null)}>
                {tr("キャンセル", "Cancel")}
              </button>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
