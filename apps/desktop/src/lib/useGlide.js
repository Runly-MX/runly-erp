// Localized FLIP for one element (CX15/CX16): when `dep` changes and the element ends up elsewhere in its container,
// it glides from where it was with a transform (Web Animations API, compositor only). One offset read per change, no
// tree-wide measuring like Motion's layout projection. Both directions (Home -> search and back) use the same path.
import { useEffect, useLayoutEffect, useRef } from "react";
import { DURATION, EASE } from "./motion";

const reduced = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useGlide(ref, dep) {
  const last = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const top = el.offsetTop;
    const before = last.current;
    last.current = top;
    if (before == null || Math.abs(before - top) < 2 || reduced() || !el.animate) return;
    el.animate([{ transform: `translateY(${before - top}px)` }, { transform: "translateY(0)" }], { duration: DURATION.view * 1000, easing: `cubic-bezier(${EASE.out.join(",")})` });
  }, [dep]); // eslint-disable-line react-hooks/exhaustive-deps
  // A window resize moves the element by itself: forget the old position so it never glides from a stale one.
  useEffect(() => {
    let frame = 0;
    const refresh = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { if (ref.current) last.current = ref.current.offsetTop; }); };
    window.addEventListener("resize", refresh);
    return () => { window.removeEventListener("resize", refresh); cancelAnimationFrame(frame); };
  }, [ref]);
}
