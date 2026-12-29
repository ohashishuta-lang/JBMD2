import React from "react";
import { language, setLanguage, tr } from "./i18n.ts";

export function LanguageSwitch() {
  return (
    <div
      className="language-switch"
      role="group"
      aria-label={tr("表示言語", "Language")}
    >
      <button
        type="button"
        lang="ja"
        aria-pressed={language() === "ja"}
        onClick={() => setLanguage("ja")}
        aria-label="日本語"
        title="日本語"
      >
        日本語
      </button>
      <button
        type="button"
        lang="en"
        aria-pressed={language() === "en"}
        onClick={() => setLanguage("en")}
        aria-label="English"
        title="English"
      >
        EN
      </button>
    </div>
  );
}
