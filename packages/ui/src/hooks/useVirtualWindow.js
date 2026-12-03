import { useLayoutEffect, useRef, useState } from 'react';
import { virtualWindow as filesWindow } from '../lib/virtual-window.js';

export function useVirtualWindow({ count, columns, rowHeight, enabled, overscan = 600 }) {
  const ref = useRef(null);
  const [viewport, setViewport] = useState({ top: 0, bottom: 1000 });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!enabled || !node) return undefined;
    let root = node.parentElement;
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = node.getBoundingClientRect();
      const clip = root?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
      const top = Math.max(0, clip.top) - box.top;
      const bottom = Math.min(window.innerHeight, clip.bottom) - box.top;
      setViewport(previous => {
        const a = filesWindow(count, columns, rowHeight, previous.top, previous.bottom, overscan);
        const b = filesWindow(count, columns, rowHeight, top, bottom, overscan);
        // Keep the existing overscan while it still covers the viewport. Moving
        // the window every row needlessly rerenders all mounted context menus.
        if (top >= a.offset + 150 && bottom <= Math.min(a.height, Math.ceil(a.end / columns) * rowHeight) - 150) return previous;
        return a.start === b.start && a.end === b.end ? previous : { top, bottom };
      });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    measure();
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    const observer = new ResizeObserver(schedule);
    observer.observe(node);
    if (root) observer.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [count, columns, rowHeight, enabled, overscan]);
  const range = enabled ? filesWindow(count, columns, rowHeight, viewport.top, viewport.bottom, overscan) : { start: 0, end: count, height: Math.ceil(count / columns) * rowHeight };
  function scrollTo(index) {
    const node = ref.current;
    if (!node || !enabled) return;
    let root = node.parentElement;
    while (root && !/auto|scroll/.test(getComputedStyle(root).overflowY)) root = root.parentElement;
    const clip = root?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    const top = node.getBoundingClientRect().top + Math.floor(index / columns) * rowHeight;
    const delta = top < clip.top ? top - clip.top : top + rowHeight > clip.bottom ? top + rowHeight - clip.bottom : 0;
    (root ?? window).scrollBy({ top: delta });
  }
  return { ref, ...range, scrollTo };
}
