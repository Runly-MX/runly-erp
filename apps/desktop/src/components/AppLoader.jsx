import { useEffect, useState } from "react";
import { Button } from "@runly/ui";
import { bootMark } from "../lib/bootTrace";

function useIsDark() {
  const [dark, setDark] = useState(
    () => document.documentElement.classList.contains("dark")
  );
  useEffect(() => {
    const obs = new MutationObserver(() =>
      setDark(document.documentElement.classList.contains("dark"))
    );
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => obs.disconnect();
  }, []);
  return dark;
}

const FETCH_TIMEOUT_MS = 6000;
const RETRY_DELAYS_MS = [2000, 5000, 10000];

// Only successful loads are cached; a failed or hung request is never kept, so the next
// attempt (or the next mount) fetches again. In-flight requests are shared between mounts.
const LOADER_CACHE = new Map();
const LOADER_INFLIGHT = new Map();

function loadLoaderMarkup(src) {
  const cached = LOADER_CACHE.get(src);
  if (cached) return Promise.resolve(cached);
  if (!LOADER_INFLIGHT.has(src)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    bootMark("loader-fetch-start");
    const request = fetch(src, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`loader ${res.status}`);
        return res.text();
      })
      .then((text) => {
        const doc = new DOMParser().parseFromString(text, "text/html");
        const data = {
          style: doc.querySelector("style")?.textContent ?? "",
          markup: doc.querySelector("body > div")?.outerHTML ?? "",
        };
        if (!data.markup) throw new Error("loader markup missing");
        LOADER_CACHE.set(src, data);
        bootMark("loader-fetch-end");
        return data;
      })
      .finally(() => {
        clearTimeout(timer);
        LOADER_INFLIGHT.delete(src);
      });
    LOADER_INFLIGHT.set(src, request);
  }
  return LOADER_INFLIGHT.get(src);
}

// Shown at once, and kept if the animation cannot be downloaded: same mark and colours as the
// pre-React splash in index.html, so the handoff to React never leaves a blank screen.
function LoaderFallback({ dark, message }) {
  return (
    <div
      role="status"
      className="absolute inset-0 grid place-content-center justify-items-center gap-4 p-6"
      style={{ background: dark ? "#070C16" : "#FBFBFC", color: dark ? "#F4F7FF" : "#0F2E69", font: "500 15px system-ui, sans-serif" }}
    >
      <style>{"@keyframes rl-fallback-pulse{0%,100%{opacity:.55;transform:scale(.96)}50%{opacity:1;transform:scale(1)}}"}</style>
      <img
        src={dark ? "/runly/runly-isotipo-dark-sm.png" : "/runly/runly-isotipo-light-sm.png"}
        width="64"
        height="64"
        alt="Runly"
        style={{ animation: "rl-fallback-pulse 1.6s ease-in-out infinite" }}
      />
      <p style={{ margin: 0 }}>{message ?? "Cargando tu espacio de trabajo"}</p>
    </div>
  );
}

/**
 * Full-screen boot/route-transition loader. Injects the official Runly
 * loader animation (hand-built HTML/CSS/SVG, apps/desktop/public/runly/)
 * straight into this page's DOM rather than framing it. The animation is an
 * enhancement: the app never waits for it, and a static fallback is visible
 * from the first render (and stays if the download fails).
 * The source file's own <script> (re-syncs all rl3-* animations to one
 * cycle) isn't executed via innerHTML, so that behavior is reimplemented
 * below instead of injected.
 *
 * slow: boot has been waiting longer than expected. A calm notice (and, with
 * onRetry, a retry button) is added; nothing is cancelled and nobody is signed out.
 */
export function AppLoader({ message = "Iniciando Runly ERP...", slow = false, onRetry }) {
  const dark = useIsDark();
  const src = dark ? "/runly/runly-loader-dark.html" : "/runly/runly-loader.html";
  const [content, setContent] = useState(() => LOADER_CACHE.get(src) ?? null);

  useEffect(() => {
    let cancelled = false;
    let retryTimer;
    function attempt(n) {
      loadLoaderMarkup(src).then(
        (data) => {
          if (!cancelled) setContent(data);
        },
        () => {
          if (cancelled || n >= RETRY_DELAYS_MS.length) return;
          retryTimer = setTimeout(() => attempt(n + 1), RETRY_DELAYS_MS[n]);
        }
      );
    }
    setContent(LOADER_CACHE.get(src) ?? null);
    attempt(0);
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
    };
  }, [src]);

  useEffect(() => {
    if (!content) return undefined;

    function sync() {
      // Older WebKit lacks document.getAnimations / timeline: the animations still run, just unsynced.
      const t = document.timeline?.currentTime;
      if (t == null || typeof document.getAnimations !== "function") return;
      document.getAnimations().forEach((a) => {
        if (typeof a.animationName === "string" && a.animationName.indexOf("rl3-") === 0) {
          try {
            a.startTime = t;
          } catch {
            // animation already finished/removed — nothing to sync
          }
        }
      });
    }
    const timer = setTimeout(sync, 60);
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => bootMark("loader-first-frame")));
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [content]);

  // Separate from the sync effect: a message change must not restart the animation.
  useEffect(() => {
    const msgEl = document.getElementById("rl3-msg");
    if (msgEl) msgEl.textContent = message;
  }, [content, message]);

  return (
    <div className="fixed inset-0 z-200">
      {content ? (
        <>
          <style>{content.style}</style>
          <div className="w-full h-full" dangerouslySetInnerHTML={{ __html: content.markup }} />
        </>
      ) : (
        <LoaderFallback dark={dark} message={message} />
      )}
      {slow && (
        <div
          role="status"
          className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-3 p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] text-center text-sm"
          style={{ color: dark ? "#F4F7FF" : "#0F2E69" }}
        >
          <p className="m-0 max-w-xs">La conexión está tardando más de lo normal. Seguimos intentando.</p>
          {onRetry && (
            <Button type="button" variant="outline" onClick={onRetry}>
              Reintentar
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
