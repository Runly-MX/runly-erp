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
// Only the reader moving up (wheel, touch, pointer or keyboard just before) stops following. Other scroll events are
// not the reader: our own jump read after the content grew, or the browser clamping scrollTop while a card re-renders
// (it shrinks and grows back before the event is dispatched).
export const USER_INPUT_MS = 800;
export const nextStick = ({ stick, prevTop, top, atEnd, byUser = true }) => (atEnd ? true : byUser && top < prevTop ? false : stick);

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
    let prevTop = el.scrollTop;
    let inputAt = -Infinity;
    let pressed = false; // a scrollbar drag can start long before it moves
    const onInput = (e) => { inputAt = performance.now(); if (e.type === "pointerdown") pressed = true; };
    const onRelease = () => { pressed = false; };
    const inputs = ["wheel", "touchmove", "pointerdown", "keydown"];
    const onScroll = () => {
      const top = el.scrollTop;
      const next = nextStick({ stick: stick.current, prevTop, top, atEnd: isAtEnd(el), byUser: pressed || performance.now() - inputAt < USER_INPUT_MS });
      prevTop = top;
      stick.current = next;
      setAtBottom((v) => (v === next ? v : next));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    for (const type of inputs) el.addEventListener(type, onInput, { passive: true });
    window.addEventListener("pointerup", onRelease);
    return () => {
      el.removeEventListener("scroll", onScroll);
      for (const type of inputs) el.removeEventListener(type, onInput);
      window.removeEventListener("pointerup", onRelease);
    };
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
    // The scroller itself can shrink after the first render (the composer moves between the dock and the footer at the
    // tablet breakpoint, the keyboard opens): keep the end in view then too.
    observer.observe(el);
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
