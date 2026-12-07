// One scroll container for a conversation: follow new content only while the reader is at the end, keep the reading
// position when older messages are prepended, and say whether the reader left the end (for an "Ir al final" button).
// Growing content (cards, charts, images, streamed text) is followed through a ResizeObserver with instant jumps, so
// nothing animates while it grows. The scroller should set `overflow-anchor: none` (we correct prepends ourselves).
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export const END_SLACK_PX = 96;

// Pure helpers (unit-tested).
export const isAtEnd = ({ scrollTop, scrollHeight, clientHeight }, slack = END_SLACK_PX) => scrollHeight - scrollTop - clientHeight <= slack;
// After a prepend the same content must stay under the reader: move by exactly what was added above.
export const prependedTop = (before, after) => after.scrollTop + (after.scrollHeight - before.scrollHeight);

// firstKey: id of the first rendered item (changes when older items are prepended).
// lastKey: id of the last item (changes when a new item is appended).
// forceKey: changes when the person sends something: always go to the end.
export function useStickToBottom({ firstKey, lastKey, forceKey } = {}) {
  const scrollerRef = useRef(null);
  const contentRef = useRef(null);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);

  const toEnd = useCallback((smooth = false) => {
    const el = scrollerRef.current;
    if (!el) return;
    stick.current = true;
    setAtBottom(true);
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" });
  }, []);

  // The reader decides: scrolling away from the end stops following, coming back resumes it.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return undefined;
    const onScroll = () => {
      const end = isAtEnd(el);
      stick.current = end;
      setAtBottom((v) => (v === end ? v : end));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  // Content that grows while the reader is at the end keeps the end in view.
  useEffect(() => {
    const el = scrollerRef.current;
    const content = contentRef.current;
    if (!el || !content || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  // Older messages prepended: keep the reading position.
  const prevFirst = useRef(firstKey);
  const snapshot = useRef(null);
  // Called right before older items are requested.
  const beforePrepend = useCallback(() => {
    const el = scrollerRef.current;
    if (el) snapshot.current = { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight };
  }, []);
  useLayoutEffect(() => {
    const el = scrollerRef.current;
    if (el && snapshot.current && prevFirst.current !== firstKey) {
      el.scrollTop = prependedTop(snapshot.current, { scrollTop: el.scrollTop, scrollHeight: el.scrollHeight });
      snapshot.current = null;
    }
    prevFirst.current = firstKey;
  }, [firstKey]);

  // A new item at the end: follow only if the reader was there.
  useLayoutEffect(() => {
    if (stick.current) toEnd(false);
  }, [lastKey, toEnd]);
  // The person's own turn: always to the end.
  useLayoutEffect(() => {
    if (forceKey) toEnd(false);
  }, [forceKey, toEnd]);

  return { scrollerRef, contentRef, atBottom, toEnd, beforePrepend };
}
