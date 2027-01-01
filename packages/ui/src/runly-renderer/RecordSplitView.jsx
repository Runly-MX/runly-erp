import { useCallback, useEffect, useState } from "react";
import { PanelLeftOpen } from "lucide-react";
import { fitsSplit } from "./record-split.js";

function readHidden(key) {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

// List pane at the left of a record when the content area is wide enough.
//   pane(onHide)          the list
//   children(showAction)  the record; showAction is the "Mostrar lista" header action or null
export function RecordSplitView({ enabled = true, storageKey, pane, children }) {
  const [node, setNode] = useState(null);
  const [wide, setWide] = useState(false);
  const key = `runly.recordList.hidden.${storageKey}`;
  const [hidden, setHidden] = useState(() => readHidden(key));
  const ref = useCallback((element) => {
    setNode(element);
    // Measured before paint, so a wide screen never flashes the narrow layout.
    if (element) setWide(fitsSplit(element.getBoundingClientRect().width));
  }, []);

  useEffect(() => {
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(([entry]) => setWide(fitsSplit(entry.contentRect.width)));
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);

  const toggle = (value) => {
    setHidden(value);
    try {
      window.localStorage.setItem(key, value ? "1" : "0");
    } catch {
      // Storage unavailable: the choice lasts only this visit.
    }
  };

  const eligible = enabled && wide;
  const showAction = eligible && hidden
    ? { key: "show-list", label: "Mostrar lista", icon: <PanelLeftOpen className="h-4 w-4" />, placement: "collapse", onClick: () => toggle(false) }
    : null;

  return (
    <div ref={ref} className="flex items-start gap-4">
      {eligible && !hidden ? pane(() => toggle(true)) : null}
      <div className="min-w-0 flex-1 space-y-4">{children(showAction)}</div>
    </div>
  );
}
