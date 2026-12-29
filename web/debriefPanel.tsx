import { tr, language } from "./i18n.ts";
import React, { useMemo } from "react";
import type { Session, Result } from "./team";
import { Glyph } from "./icons";
import { buildDebrief, debriefHTML } from "./debrief";
import "./debrief.css";

export function DebriefPanel({
  session,
  result,
}: {
  session: Session;
  result: Result;
}) {
  const report = useMemo(
    () => buildDebrief(session, result),
    [session, result, language()],
  );
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([debriefHTML(report)], { type: "text/html;charset=utf-8" }),
    );
    a.download = `JBMD2-debrief-${session.seed}.html`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return (
    <section
      className="db-report"
      id="team-debrief"
      aria-labelledby="db-heading"
    >
      <div className="db-title">
        <h2 id="db-heading">{tr("振り返りレポート", "Debrief report")}</h2>
        <small>{report.meta}</small>
        <button type="button" onClick={download}>
          <Glyph name="file" />
          {tr("レポートを保存（HTML）", "Save report (HTML)")}
        </button>
      </div>
      <dl className="db-stats">
        {report.metrics.map(({ label, value, detail }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value}
              <small>{detail}</small>
            </dd>
          </div>
        ))}
      </dl>
      <div className="db-cases">
        {report.entries.map((entry) => (
          <article key={entry.id}>
            <h3>
              {entry.id}
              <span data-valid={entry.valid}>{entry.status}</span>
            </h3>
            <dl>
              {entry.fields.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <p>{entry.lesson}</p>
          </article>
        ))}
      </div>
      <p className="db-note">{report.note}</p>
    </section>
  );
}
