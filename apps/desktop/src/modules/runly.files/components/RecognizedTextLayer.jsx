import { useEffect, useRef } from 'react';
import { useFileContent } from '../hooks/useFileContent';
import { canvasMatches, overlayRotation } from '../lib/content-overlay';

const MAX_WORD_NODES = 2500; // above this only matches/selection are drawn: bounded DOM on dense pages
const LONG_PRESS_MS = 450;

// Independent, reversible SVG layer over the original image/page. It shares the OCR canvas coordinate system through
// the viewBox, so the viewer's own CSS zoom/pan/resize/rotation moves it with the bitmap without extra math.
export function RecognizedTextLayer({ file, page, publication, matches, active, textMode, selected, onWord, onLine, onRange, natural = null, rotation = 0 }) {
  const drag = useRef(null);
  // Touch: a long press on a word selects its line; a second finger (pinch) cancels the press and the tap.
  const press = useRef(null);
  useEffect(() => {
    // The click that ends a drag must still see it, so the anchor is cleared one tick after the pointer is released.
    const release = event => {
      if (drag.current) setTimeout(() => { drag.current = null; }, 0);
      if (press.current && event.pointerId === press.current.id) clearTimeout(press.current.timer);
    };
    const second = event => { if (event.pointerType === 'touch' && press.current && event.pointerId !== press.current.id) { clearTimeout(press.current.timer); press.current.cancelled = true; } };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('pointerdown', second, true);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      window.removeEventListener('pointerdown', second, true);
      clearTimeout(press.current?.timer);
    };
  }, []);
  const needsWords = Boolean(page?.wordsOmitted);
  const fetched = useFileContent(file, needsWords, page?.unit, publication);
  const words = needsWords ? fetched.data?.data?.publishedAt === publication
    ? fetched.data.data.pages?.find(item => item.unit === page.unit)?.words ?? [] : [] : page?.words ?? [];
  const canvas = page?.engine?.canvas;
  const codes = page?.codes ?? [];
  if (!canvasMatches(canvas, natural) || (!words.length && !codes.length)) return null;
  const layout = overlayRotation(canvas.width, canvas.height, rotation);
  const stroke = Math.max(1, canvas.width / 1000);
  const hit = new Map();
  matches.forEach((match, matchIndex) => match.words.forEach(word => hit.set(word.index, matchIndex)));
  const activeSet = new Set(active?.unit === page.unit ? active.words.map(word => word.index) : []);
  const interactive = textMode && words.length <= MAX_WORD_NODES;
  const visible = interactive ? words.map((word, index) => [word, index])
    : [...new Set([...hit.keys(), ...(selected ?? [])])].filter(index => words[index]).map(index => [words[index], index]);
  return <svg data-ocr-overlay="" role="group" aria-label={textMode ? 'Texto reconocido seleccionable' : 'Coincidencias del texto reconocido'}
    className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${layout.width} ${layout.height}`} preserveAspectRatio="none">
    <g transform={layout.transform}>{codes.map((code, index) => (textMode || matches.some(match => match.codeIndex === index)) && <polygon key={`code-${index}`} points={code.polygon.join(' ')}
      data-code-match={active?.unit === page.unit && active?.codeIndex === index ? 'active' : undefined}
      fill="none" stroke={active?.unit === page.unit && active?.codeIndex === index ? '#f59e0b' : '#8b5cf6'} strokeWidth={stroke} strokeDasharray={`${stroke * 4} ${stroke * 3}`}>
      <title>{code.format}: {code.value}</title>
    </polygon>)}{visible.filter(([word]) => word?.text?.trim()).map(([word, index]) => {
      const isHit = hit.has(index), isSelected = selected?.has(index);
      const Shape = word.polygon ? 'polygon' : 'rect';
      const shape = word.polygon ? { points: word.polygon.join(' ') } : { x: word.x, y: word.y, width: word.width, height: word.height };
      return <Shape key={index} {...shape}
        data-viewer-no-gesture={interactive ? '' : undefined}
        data-selected={isSelected ? '' : undefined} data-match={activeSet.has(index) ? 'active' : isHit ? 'hit' : undefined}
        fill={isSelected ? '#3b82f6' : activeSet.has(index) ? '#fb923c' : isHit ? '#facc15' : 'transparent'} fillOpacity={isSelected ? 0.35 : isHit ? 0.35 : 0}
        stroke={isSelected ? '#2563eb' : isHit ? '#f59e0b' : interactive ? '#94a3b8' : 'none'} strokeOpacity={interactive && !isHit && !isSelected ? 0.45 : 1} strokeWidth={stroke}
        style={interactive ? { pointerEvents: 'all', cursor: 'text' } : undefined}
        onPointerDown={interactive ? event => {
          event.stopPropagation(); // words are never a pan handle; touch keeps its own gestures
          if (event.pointerType === 'mouse' && event.button === 0) drag.current = { anchor: index, moved: false };
          if (event.pointerType === 'touch') {
            clearTimeout(press.current?.timer);
            const start = { x: event.clientX, y: event.clientY };
            press.current = { id: event.pointerId, start, cancelled: false, fired: false,
              timer: setTimeout(() => { if (press.current && !press.current.cancelled) { press.current.fired = true; onLine(page.unit, index, words); } }, LONG_PRESS_MS) };
          }
        } : undefined}
        onPointerMove={interactive ? event => {
          const state = press.current;
          if (state && event.pointerId === state.id && Math.hypot(event.clientX - state.start.x, event.clientY - state.start.y) > 8) { clearTimeout(state.timer); state.cancelled = true; }
        } : undefined}
        onPointerEnter={interactive ? event => {
          const state = drag.current;
          if (!state || event.buttons !== 1 || index === state.anchor && !state.moved) return;
          onRange?.(page.unit, state.anchor, index, !state.moved); state.moved = true;
        } : undefined}
        onClick={interactive ? event => {
          event.stopPropagation();
          if (drag.current?.moved || press.current?.fired || press.current?.cancelled) { press.current = null; return; }
          press.current = null;
          onWord(page.unit, index);
        } : undefined}
        onDoubleClick={interactive ? event => { event.stopPropagation(); onLine(page.unit, index, words); } : undefined}>
        <title>{word.text}{Number.isFinite(word.confidence) ? ` · Puntuación del reconocedor ${Math.round(word.confidence)} (sin calibrar)` : ''}</title>
      </Shape>;
    })}</g>
  </svg>;
}
