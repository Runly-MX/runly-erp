import { useEffect, useMemo, useState } from "react";
import { useBootLoaderStore } from "../stores/bootLoader";
import { AppLoader } from "./AppLoader";

const SLOW_AFTER_MS = 12000;
const RETRY_AFTER_MS = 20000;

// Mounted once at a fixed position in the tree (see AppEntry.jsx) so it
// survives every boot-phase transition instead of being unmounted and
// remounted alongside the gate that currently needs it.
export function BootLoaderOverlay() {
  const reasons = useBootLoaderStore((s) => s.reasons);
  const message = useMemo(() => {
    for (const value of reasons.values()) {
      if (typeof value === "string") return value;
    }
    return undefined;
  }, [reasons]);

  const active = reasons.size > 0;
  // Gates hand off with a one-render gap where no reason is active; hiding
  // immediately would unmount the loader and restart its animation.
  const [visible, setVisible] = useState(active);
  useEffect(() => {
    if (active) {
      setVisible(true);
      return undefined;
    }
    const t = setTimeout(() => setVisible(false), 250);
    return () => clearTimeout(t);
  }, [active]);

  // Slow is not failed: after SLOW_AFTER_MS of continuous loading a notice appears and, later, a
  // retry. The boot keeps going underneath; nothing is cancelled and no session is touched.
  const [slow, setSlow] = useState(false);
  const [canRetry, setCanRetry] = useState(false);
  useEffect(() => {
    if (!visible) {
      setSlow(false);
      setCanRetry(false);
      return undefined;
    }
    const slowTimer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    const retryTimer = setTimeout(() => setCanRetry(true), RETRY_AFTER_MS);
    return () => {
      clearTimeout(slowTimer);
      clearTimeout(retryTimer);
    };
  }, [visible]);

  if (!active && !visible) return null;
  return <AppLoader message={message} slow={slow} onRetry={canRetry ? () => window.location.reload() : undefined} />;
}
