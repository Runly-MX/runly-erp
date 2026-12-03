// Progressive document content / OCR search for the universal input. Runs after
// the general search (longer debounce, own request), never blocks it, and is
// cancelled on every keystroke, company switch and logout. A 403 (no Files
// permission) or a disabled OCR index just yields nothing.
import { useEffect, useState } from "react";
import { runly } from "./runly";

export const CONTENT_MIN_LENGTH = 3;
export const CONTENT_DEBOUNCE_MS = 450;
export const CONTENT_LIMIT = 6;

export function useContentSearch({ enabled, query, token, companyId }) {
  const trimmed = query.trim();
  const active = Boolean(enabled && token && companyId) && trimmed.length >= CONTENT_MIN_LENGTH;
  const reqKey = `${companyId ?? ""}|${trimmed}`;
  const [state, setState] = useState({ key: null, data: [] });

  useEffect(() => {
    if (!active) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      runly.contentIntelligence
        .search({ q: trimmed, limit: CONTENT_LIMIT }, token, controller.signal)
        .then((res) => setState({ key: reqKey, data: Array.isArray(res?.data) ? res.data : [] }))
        .catch((err) => {
          if (err?.name !== "AbortError") setState({ key: reqKey, data: [] });
        });
    }, CONTENT_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, reqKey, trimmed, token]);

  // Results only for the exact company + text they were asked for.
  const fresh = active && state.key === reqKey;
  return { data: fresh ? state.data : [], loading: active && !fresh };
}
