// Keep display preferences out of exercise state and protocol messages. Each
// open desk can use its own language. New windows inherit the saved preference.
import { englishServerText } from "./serverText.ts";

export type Language = "ja" | "en";
const preference = "jbmd.language";

export function resolveLanguage(
  query: string | null,
  saved: string | null,
  browser: string,
): Language {
  if (query === "en" || query === "ja") return query;
  if (saved === "en" || saved === "ja") return saved;
  return /^ja(?:-|$)/i.test(browser) ? "ja" : "en";
}

function initialLanguage(): Language {
  if (typeof window === "undefined") return "ja";
  let saved = null;
  try {
    saved = window.localStorage.getItem(preference);
  } catch {
    // The viewer also runs with storage disabled.
  }
  return resolveLanguage(
    new URLSearchParams(window.location.search).get("lang"),
    saved,
    window.navigator.language,
  );
}

let active = initialLanguage();
export const language = () => active;
export const tr = (ja: string, en: string) => (active === "ja" ? ja : en);
export const serverText = (s: string) =>
  active === "en" ? englishServerText(s) : s;

const listeners = new Set<() => void>();
export function subscribeLanguage(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setLanguage(next: Language) {
  if (next === active) return;
  active = next;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(preference, next);
    } catch {
      // A blocked preference store must never interrupt a running session.
    }
    // Do not add a query to the read-only viewer, which rejects query strings.
    const url = new URL(window.location.href);
    if (url.searchParams.has("lang")) {
      url.searchParams.set("lang", next);
      window.history.replaceState(window.history.state, "", url);
    }
  }
  listeners.forEach((listener) => listener());
}
