// Builder workspace — per-viewer layout preferences (nav width / collapsed, inspector).
// Local only: the definition never depends on them. Storage may be blocked.
import { useCallback, useEffect, useState } from "react";

const KEY = "runly.builder.workspace.layout";
export const NAV_MIN = 208;
export const NAV_MAX = 320;
const DEFAULTS = { navWidth: 248, navCollapsed: false, inspectorOpen: true };

function read() {
  try { return { ...DEFAULTS, ...JSON.parse(window.localStorage.getItem(KEY) ?? "{}") }; } catch { return DEFAULTS; }
}

export function useWorkspaceLayout() {
  const [layout, setLayout] = useState(read);
  useEffect(() => {
    try { window.localStorage.setItem(KEY, JSON.stringify(layout)); } catch { /* storage blocked */ }
  }, [layout]);
  const patch = useCallback((next) => setLayout((current) => ({ ...current, ...next })), []);
  return [layout, patch];
}

export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => typeof window !== "undefined" && window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const onChange = (event) => setMatches(event.matches);
    setMatches(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [query]);
  return matches;
}
