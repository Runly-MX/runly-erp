import { useEffect, useRef, useState } from "react";
import { Hand, TextSelect, X } from "lucide-react";
import { COMPACT_PX, SNAP_RATIO, SNAPS, pickSheetSnap } from "../lib/viewer-sheet-snap.js";

const WIDTH_KEY = "runly.viewer.textPanelWidth";
const MIN_WIDTH = 300;
const MAX_WIDTH = 560;
const DEFAULT_WIDTH = 360;
const SNAP_BASIS = { compact: `${COMPACT_PX}px`, mid: `${SNAP_RATIO.mid * 100}%`, full: `${SNAP_RATIO.full * 100}%` };

const wideNow = () => typeof window === "undefined"
  || window.innerWidth >= 900 || (window.innerWidth >= 640 && window.innerWidth > window.innerHeight * 1.5);

// Sidebar when the image keeps enough room beside it (desktop, tablet landscape, phone landscape); bottom sheet otherwise.
// Decided by the space actually available, never by device detection.
export function useViewerPanelWide(enabled) {
  const [wide, setWide] = useState(wideNow);
  useEffect(() => {
    if (!enabled) return undefined;
    const update = () => setWide(wideNow());
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, [enabled]);
  return wide;
}

// Explore (pan/zoom) vs select text. Pinch-zoom keeps working in both modes.
function ModeSwitch({ selecting, onChange }) {
  const item = (active) => [
    "flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors duration-150",
    active ? "bg-[hsl(var(--background))] text-[hsl(var(--foreground))] shadow-sm" : "text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))]",
  ].join(" ");
  return (
    <div role="group" aria-label="Modo de interacción" className="flex shrink-0 items-center rounded-lg bg-[hsl(var(--muted))] p-0.5">
      <button type="button" aria-pressed={!selecting} onClick={() => onChange(false)} className={item(!selecting)} title="Mover y ampliar la imagen">
        <Hand className="h-3.5 w-3.5" />Explorar
      </button>
      <button type="button" aria-pressed={selecting} onClick={() => onChange(true)} className={item(selecting)} title="Seleccionar texto sobre la imagen">
        <TextSelect className="h-3.5 w-3.5" />Seleccionar texto
      </button>
    </div>
  );
}

function CloseButton({ onClose }) {
  return (
    <button type="button" onClick={onClose} aria-label="Cerrar panel de texto" title="Cerrar panel"
      className="ml-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))]">
      <X className="h-4 w-4" />
    </button>
  );
}

// Right sidebar of the viewer: resizable (drag or arrow keys on the edge), width remembered, independent scroll.
export function ViewerTextSidebar({ children, mode, onClose }) {
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(WIDTH_KEY));
      return saved >= MIN_WIDTH && saved <= MAX_WIDTH ? saved : DEFAULT_WIDTH;
    } catch { return DEFAULT_WIDTH; }
  });
  const drag = useRef(null);
  const max = () => Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(window.innerWidth * 0.45)));
  const shown = Math.min(width, max());
  const clamp = (value) => Math.round(Math.min(max(), Math.max(MIN_WIDTH, value)));
  const save = (value) => { try { localStorage.setItem(WIDTH_KEY, String(value)); } catch { /* private mode */ } };
  const end = () => { if (drag.current) { save(drag.current.last); drag.current = null; } };
  return (
    <aside aria-label="Texto reconocido" data-viewer-text-panel="sidebar" style={{ width: shown }}
      className="relative flex min-h-0 shrink-0 flex-col border-l border-[hsl(var(--border))] bg-[hsl(var(--background))]">
      <div role="separator" aria-orientation="vertical" aria-label="Ancho del panel de texto" tabIndex={0}
        aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH} aria-valuenow={shown}
        onKeyDown={(e) => {
          const step = e.key === "ArrowLeft" ? 16 : e.key === "ArrowRight" ? -16 : 0;
          if (!step) return;
          e.preventDefault();
          const next = clamp(shown + step);
          setWidth(next); save(next);
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          drag.current = { x: e.clientX, w: shown, last: shown };
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          drag.current.last = clamp(drag.current.w + drag.current.x - e.clientX);
          setWidth(drag.current.last);
        }}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
        className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none transition-colors hover:bg-[hsl(var(--primary)/0.25)] focus-visible:bg-[hsl(var(--primary)/0.4)]" />
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[hsl(var(--border))] px-3">
        {mode && <ModeSwitch {...mode} />}
        <CloseButton onClose={onClose} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
    </aside>
  );
}

// Bottom sheet inside the viewer (in flow, so the image refits above it): compact, mid and expanded positions.
// Only the handle drags the sheet; the text scrolls on its own and never moves the sheet.
export function ViewerTextSheet({ children, mode, onClose }) {
  const [snap, setSnap] = useState("mid");
  const [dragHeight, setDragHeight] = useState(null);
  const rootRef = useRef(null);
  const drag = useRef(null);
  const step = (dir) => setSnap((s) => SNAPS[Math.min(SNAPS.length - 1, Math.max(0, SNAPS.indexOf(s) + dir))]);
  const end = (e) => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    setDragHeight(null);
    if (!state.moved) { setSnap((s) => (s === "full" ? "mid" : SNAPS[SNAPS.indexOf(s) + 1])); return; }
    const parent = rootRef.current?.parentElement?.clientHeight || window.innerHeight;
    setSnap(pickSheetSnap({
      from: state.snap,
      height: state.h - (e.clientY - state.y),
      parent,
      velocity: (e.clientY - state.lastY) / Math.max(1, e.timeStamp - state.lastT),
    }));
  };
  return (
    <section ref={rootRef} aria-label="Texto reconocido" data-viewer-text-panel="sheet" data-snap={snap}
      style={{ flexBasis: dragHeight != null ? `${dragHeight}px` : SNAP_BASIS[snap] }}
      className={`relative flex min-h-0 shrink-0 grow-0 flex-col overflow-hidden rounded-t-xl border-t border-[hsl(var(--border))] bg-[hsl(var(--background))] shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.25)] ${dragHeight != null ? "" : "transition-[flex-basis] duration-200 ease-out motion-reduce:transition-none"}`}>
      <div className="shrink-0 touch-none select-none"
        onPointerDown={(e) => {
          if (e.target.closest("button:not([data-sheet-handle])")) return;
          const h = rootRef.current.getBoundingClientRect().height;
          drag.current = { y: e.clientY, h, snap, moved: false, lastY: e.clientY, lastT: e.timeStamp };
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
        }}
        onPointerMove={(e) => {
          const state = drag.current;
          if (!state) return;
          const dy = e.clientY - state.y;
          if (!state.moved && Math.abs(dy) < 6) return;
          state.moved = true;
          state.lastY = e.clientY; state.lastT = e.timeStamp;
          const parent = rootRef.current?.parentElement?.clientHeight || window.innerHeight;
          setDragHeight(Math.min(parent * SNAP_RATIO.full, Math.max(COMPACT_PX, state.h - dy)));
        }}
        onPointerUp={end}
        onPointerCancel={() => { drag.current = null; setDragHeight(null); }}>
        <button type="button" data-sheet-handle="" aria-label="Ajustar el panel de texto" aria-expanded={snap !== "compact"}
          onKeyDown={(e) => { if (e.key === "ArrowUp") { e.preventDefault(); step(1); } else if (e.key === "ArrowDown") { e.preventDefault(); step(-1); } }}
          className="flex h-4 w-full items-center justify-center outline-none focus-visible:bg-[hsl(var(--muted))]">
          <span className="h-1 w-10 rounded-full bg-[hsl(var(--muted-foreground)/0.4)]" />
        </button>
        <div className="flex h-11 items-center gap-2 px-3 pb-1">
          {mode && <ModeSwitch {...mode} />}
          <CloseButton onClose={onClose} />
        </div>
      </div>
      <div className={`min-h-0 flex-1 overscroll-contain border-t border-[hsl(var(--border))] ${snap === "compact" && dragHeight == null ? "overflow-hidden" : "overflow-y-auto"}`}
        inert={snap === "compact" && dragHeight == null}>
        {children}
      </div>
    </section>
  );
}
