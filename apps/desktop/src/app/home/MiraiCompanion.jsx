// MirAI's presence on the Inicio: it looks at the cursor, waves when touched, throws hearts on
// a double click/tap, greets by time of day, sleeps late at night, wears the holiday of the
// calendars the person enabled and nudges unread messages. Everything is transform/opacity,
// the cursor follows through CSS variables (no re-render per move) and reduced motion keeps
// it still. `state` is the live activity: "idle" | "listening" | "thinking".
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useSpring, useTransform, useVelocity } from "motion/react";
import { Heart, Moon, Sparkle } from "lucide-react";
import { MiraiAvatar, cn } from "@runly/ui";
import { holidaysForYear } from "../../modules/runly.calendar/lib/holidays";
import { useCalendarStore } from "../../modules/runly.calendar/stores/useCalendarStore";
import { useChatUnreadCount } from "../../modules/runly.chat/hooks/useChatConversations";
import { heartBurst, isBirthday, momentFor, unreadLine } from "../../lib/miraiMoments";
import { setPlaying, useMiraiCostume } from "../../lib/miraiCostume";
import { useMiraiVisualState } from "../../lib/mirai/useMiraiVisualState.js";
import { miraiSounds } from "../../lib/mirai/soundsBrowser.js";

let greetedThisLoad = false;
const DOUBLE_MS = 380;
const clamp = (v) => Math.max(-1, Math.min(1, v));

function todayHoliday(countries) {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return holidaysForYear(now.getFullYear(), countries).find((h) => h.startAt.startsWith(day)) ?? null;
}

export function MiraiCompanion({ size = 72, firstName = "", birthDate = null, state = "idle", className }) {
  const navigate = useNavigate();
  const rootRef = useRef(null);
  const countries = useCalendarStore((s) => s.holidayCountries);
  const unread = useChatUnreadCount();
  const birthday = isBirthday(birthDate);
  const moment = useMemo(() => momentFor({ name: firstName, holiday: todayHoliday(countries ?? []), birthday }), [firstName, countries, birthday]);

  const [bubble, setBubble] = useState(() => (greetedThisLoad ? null : { text: moment.note, kind: "greeting" }));
  const [hearts, setHearts] = useState([]);
  const [wave, setWave] = useState(0);
  const [love, setLove] = useState(false);
  const lastTap = useRef(0);
  const taps = useRef([]);
  // Drag / flick / hold: MirAI follows the finger or mouse, stretches with speed, spins when flicked and purrs when held.
  const reduced = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const vx = useSpring(useVelocity(x), { stiffness: 300, damping: 40 });
  const vy = useSpring(useVelocity(y), { stiffness: 300, damping: 40 });
  const stretch = useTransform([vx, vy], ([a, b]) => 1 + Math.min(Math.hypot(a, b) / 5000, 0.22));
  const squash = useTransform([vx, vy], ([a, b]) => 1 - Math.min(Math.hypot(a, b) / 9000, 0.14));
  const lean = useTransform(vx, (v) => Math.max(-18, Math.min(18, v / 45)));
  const [dragging, setDragging] = useState(false);
  const [dizzy, setDizzy] = useState(false);
  const [spin, setSpin] = useState({ key: 0, dir: 1 });
  const dragged = useRef(false);
  const hold = useRef(0);
  const costume = useMiraiCostume();
  // Visual state: the product's activity is the base; a greeting plays once on top of it (never loops).
  const [visual, flash] = useMiraiVisualState(state);

  // Greets once per page load, then rests; a new unread message gets one nudge.
  // The birthday gets one finite confetti burst (lazy, Canvas 2D), not an endless animation, and a greeting wave.
  useEffect(() => {
    const first = !greetedThisLoad;
    greetedThisLoad = true;
    if (!first) return undefined;
    flash("greeting");
    if (!moment.birthday) return undefined;
    const t = setTimeout(() => {
      const r = rootRef.current?.getBoundingClientRect();
      if (r) import("../../lib/mirai/confetti.js").then((m) => m.burst({ x: r.left + r.width / 2, y: r.top + r.height / 2 })).catch(() => {});
    }, 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount
  }, []);
  useEffect(() => {
    if (!bubble) return undefined;
    const t = setTimeout(() => setBubble(null), bubble.kind === "greeting" ? 6000 : 5000);
    return () => clearTimeout(t);
  }, [bubble]);
  const lastUnread = useRef(unread);
  useEffect(() => {
    if (unread > lastUnread.current && !bubble) {
      setBubble({ text: unreadLine(unread), kind: "unread" });
      setWave((n) => n + 1);
    }
    lastUnread.current = unread;
  }, [unread, bubble]);

  // The eyes follow the pointer (and the last touch). rAF-throttled, written straight to CSS variables.
  useEffect(() => {
    const el = rootRef.current;
    if (!el || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    let raf = 0;
    let idle = 0;
    const look = (x, y) => {
      el.style.setProperty("--mirai-gx", String(x));
      el.style.setProperty("--mirai-gy", String(y));
    };
    const onMove = (e) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        look(clamp((e.clientX - (r.left + r.width / 2)) / 260), clamp((e.clientY - (r.top + r.height / 2)) / 260));
      });
      clearTimeout(idle);
      // After a few seconds without moving it glances around by itself.
      idle = setTimeout(function glance() {
        look(Math.random() * 1.6 - 0.8, Math.random() * 0.8 - 0.3);
        idle = setTimeout(() => { look(0, 0); idle = setTimeout(glance, 4000 + Math.random() * 5000); }, 900);
      }, 5000);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onMove);
      cancelAnimationFrame(raf);
      clearTimeout(idle);
    };
  }, []);

  // One tap waves (and repeats the greeting); two quick taps throw hearts. Works for mouse and touch.
  function onPointerDown() {
    dragged.current = false;
    clearTimeout(hold.current);
    // Holding still is petting: it purrs with slow hearts.
    hold.current = setTimeout(() => {
      if (dragged.current) return;
      lastTap.current = 0;
      const id = performance.now();
      setHearts((h) => [...h.slice(-2), { id, items: heartBurst(4) }]);
      setLove(true);
      navigator.vibrate?.(15);
      setTimeout(() => setHearts((h) => h.filter((b) => b.id !== id)), 1600);
      setTimeout(() => setLove(false), 2200);
      dragged.current = true; // the release after a long press is not a tap
    }, 650);
  }
  function onDragEnd(_e, info) {
    setDragging(false);
    // A fast flick makes it spin; the world keeps turning for a moment (dizzy).
    if (Math.abs(info.velocity.x) > 800 || Math.abs(info.velocity.y) > 1000) {
      setSpin((p) => ({ key: p.key + 1, dir: info.velocity.x >= 0 ? 1 : -1 }));
      setDizzy(true);
      setTimeout(() => setDizzy(false), 1600);
      navigator.vibrate?.(20);
    }
  }
  function onPointerUp() {
    clearTimeout(hold.current);
    if (dragged.current) { dragged.current = false; return; }
    const now = performance.now();
    // Easter egg: five quick taps open the game.
    taps.current = [...taps.current.filter((t) => now - t < 1800), now];
    if (taps.current.length >= 5) {
      taps.current = [];
      setPlaying(true);
      return;
    }
    if (now - lastTap.current < DOUBLE_MS) {
      lastTap.current = 0;
      const id = now;
      setHearts((h) => [...h.slice(-2), { id, items: heartBurst(7) }]);
      setLove(true);
      setTimeout(() => setHearts((h) => h.filter((b) => b.id !== id)), 1600);
      setTimeout(() => setLove(false), 1800);
      return;
    }
    lastTap.current = now;
    setWave((n) => n + 1);
    flash("greeting");
    miraiSounds.play("tap");
    if (!bubble) setBubble({ text: moment.note, kind: "greeting" });
  }

  const awake = state !== "idle" || !moment.sleepy;
  const mood = dizzy ? "dizzy" : dragging ? "wow" : love ? "love" : !awake ? "sleepy" : moment.mood;

  return (
    <div ref={rootRef} className={cn("relative inline-flex flex-col items-center", className)}>
      {/* In the layout flow (not absolute): the slot grows above MirAI so the bubble can never sit under the header,
          and its width follows the text, not the avatar. */}
      <AnimatePresence initial={false}>
        {bubble && (
          <motion.div
            key={bubble.kind + bubble.text}
            initial={reduced ? false : { height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 38 }}
            className="-mx-4 flex flex-col items-center overflow-hidden px-4"
          >
            <button
              type="button"
              onClick={() => (bubble.kind === "unread" ? navigate("/app/m/runly.chat") : setBubble(null))}
              className="fluid-glass mt-1 w-max max-w-[min(20rem,calc(100vw-2.5rem))] cursor-pointer text-balance rounded-2xl px-4 py-2.5 text-center text-sm font-medium leading-snug text-[hsl(var(--foreground))] outline-none focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50"
            >
              {bubble.text}
            </button>
            <span aria-hidden className="mb-1 mt-px h-2 w-3.5 bg-[var(--fluid-glass-bg-strong)] [clip-path:polygon(0_0,100%_0,50%_100%)]" />
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div
        drag={!reduced}
        dragSnapToOrigin
        dragElastic={0.6}
        dragMomentum={false}
        dragTransition={{ bounceStiffness: 260, bounceDamping: 14 }}
        onDragStart={() => { dragged.current = true; clearTimeout(hold.current); setDragging(true); }}
        onDragEnd={onDragEnd}
        style={{ x, y, scaleX: stretch, scaleY: squash, rotate: lean, touchAction: "none" }}
        className="relative"
      >
      <motion.div key={spin.key} initial={{ rotate: 0 }} animate={{ rotate: spin.key ? 360 * spin.dir * 2 : 0 }} transition={{ duration: 0.9, ease: "easeOut" }}>
      <motion.button
        key={wave}
        type="button"
        aria-label="MirAI"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => clearTimeout(hold.current)}
        initial={wave ? { rotate: -10, y: 0 } : false}
        animate={wave ? { rotate: [-10, 10, -6, 4, 0], y: [0, -8, 0] } : { y: 0 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
        whileTap={{ scale: 0.94 }}
        className="relative cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50"
      >
        <MiraiAvatar size={size} animated state={visual} mood={mood} accessory={costume.hat ?? moment.accessory} glasses={costume.glasses} extra={costume.extra} color={costume.color} title="MirAI" />
        {unread > 0 && <span aria-hidden className="absolute right-1 top-1 h-3 w-3 rounded-full border-2 border-[hsl(var(--background))] bg-rose-500" />}
        {!awake && <Moon size={14} aria-hidden className="absolute -right-1 top-0 text-[hsl(var(--muted-foreground))] motion-safe:animate-pulse" />}
        {hearts.map((burst) => burst.items.map((h) => (
          <motion.span
            key={`${burst.id}-${h.i}`}
            aria-hidden
            initial={{ opacity: 0, y: 0, x: 0, scale: 0.4 }}
            animate={{ opacity: [0, 1, 0], y: -h.rise, x: h.angle, scale: [0.4, 1, 0.9] }}
            transition={{ duration: 1.3, delay: h.delay / 1000, ease: "easeOut" }}
            className="pointer-events-none absolute left-1/2 top-1/3 text-rose-500"
          >
            <Heart size={14} fill="currentColor" />
          </motion.span>
        )))}
        {dizzy && [0, 1, 2].map((i) => (
          <motion.span key={i} aria-hidden className="pointer-events-none absolute left-1/2 top-0 text-amber-400" animate={{ rotate: 360 }} transition={{ duration: 1.1, repeat: Infinity, ease: "linear", delay: i * 0.12 }} style={{ transformOrigin: "0 -2px", marginLeft: (i - 1) * 14 }}>
            <Sparkle size={11} fill="currentColor" />
          </motion.span>
        ))}
      </motion.button>
      </motion.div>
      </motion.div>
    </div>
  );
}
