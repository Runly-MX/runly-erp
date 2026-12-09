// A character pose on a small canvas. One-shot clips (victory, defeat) play once and stop; loops show their first frame.
// The animation frame is released on unmount; with reduced motion the pose is drawn still.
import { useEffect, useRef } from "react";
import { drawPose } from "../render/pose.js";

export default function PoseCanvas({ char, characterId, clip = "idle", size = 64, reduced = false, label }) {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return undefined;
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    c.width = Math.round(size * dpr); c.height = Math.round(size * dpr);
    const ctx = c.getContext("2d");
    const dur = char?.man?.clips?.[clip]?.loop === false ? char.man.clips[clip].durationMs : 0;
    let raf = 0;
    const t0 = performance.now();
    const draw = (now) => {
      const ms = reduced || !dur ? (dur ? dur - 1 : 0) : Math.min(now - t0, dur - 1);
      drawPose(ctx, char, characterId, clip, ms, c.width, c.height, { reduced });
      if (!reduced && dur && now - t0 < dur) raf = requestAnimationFrame(draw);
    };
    draw(t0);
    return () => { cancelAnimationFrame(raf); c.width = 0; c.height = 0; };
  }, [char, characterId, clip, size, reduced]);
  return <canvas ref={ref} style={{ width: size, height: size }} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}
