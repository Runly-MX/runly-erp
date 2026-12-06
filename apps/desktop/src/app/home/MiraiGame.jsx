// MirAI's easter-egg game "Saltos" (opened with /jugar or five taps on MirAI). The rules live in lib/miraiGame.js (pure);
// this file is the view: Canvas 2D with the v2 art (parallax space, lanes, platforms, the composed avatar with its outfit),
// the finite effects, the defeat sequence, pause and the sounds of the shared MirAI sound service (off by default).
import { useCallback, useEffect, useRef, useState } from "react";
import { Gamepad2, Pause, Play, RotateCcw, Trophy, Volume2, VolumeX } from "lucide-react";
import "./mirai-game.css";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@runly/ui";
import { toast } from "sonner";
import { useAuth } from "../../auth/AuthProvider";
import { H, LANES, W, createGame, nextRow, playerPos, readBest, saveBest, step, tap } from "../../lib/miraiGame";
import { defeatFrame, makeDebris, makeParticles, stepDebris, stepParticles } from "../../lib/miraiGameView";
import { draw } from "../../lib/miraiGameDraw";
import { loadGameArt } from "../../lib/miraiGameArt";
import { setPlaying, useMiraiCostume } from "../../lib/miraiCostume";
import { miraiSounds, useMiraiSoundPrefs } from "../../lib/mirai/soundsBrowser";

const KEYS = { 1: 0, 2: 1, 3: 2, 4: 3, a: 0, s: 1, d: 2, f: 3 };
const prefersReduced = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const freshView = (color) => ({ color, reduced: prefersReduced(), landed: 0, appear: 0, popups: [], particles: [], dust: [], sparks: [], debris: [], crumbleInit: new Map(), hideRow: null, flash: 0, flashLane: null, slide: 0, defeatFrame: null });

function GameCanvas({ onOver, best }) {
  const canvasRef = useRef(null);
  const costume = useMiraiCostume();
  const prefs = useMiraiSoundPrefs();
  const color = costume.color || (typeof document !== "undefined" && getComputedStyle(document.documentElement).getPropertyValue("--brand-primary").trim()) || "#7c3aed";
  const run = useRef({ g: createGame(), started: false, paused: false, reported: false, defeat: null, lastLane: null, view: freshView(color) });
  const artRef = useRef(null);
  const [art, setArt] = useState(null);
  const [hud, setHud] = useState({ score: 0, combo: 0, over: null, started: false, newBest: false });
  const [paused, setPausedState] = useState(false);
  const audible = prefs.enabled && prefs.channels.game;

  // The art is rasterized for this person's color and outfit when the game opens, and released when it closes.
  useEffect(() => {
    let alive = true;
    let loaded = null;
    loadGameArt(costume, color).then((a) => { if (!alive) { a.dispose(); return; } loaded = a; artRef.current = a; setArt(a); }).catch(() => {});
    return () => { alive = false; loaded?.dispose(); artRef.current = null; };
  }, [costume.hat, costume.glasses, costume.extra, color]);

  const restart = useCallback(() => {
    const prev = run.current;
    run.current = { ...prev, g: createGame(), started: true, paused: false, reported: false, defeat: null, lastLane: null, view: freshView(color) };
    setPausedState(false);
    setHud({ score: 0, combo: 0, over: null, started: true, newBest: false });
  }, [color]);

  const setPaused = useCallback((value) => { const s = run.current; if (!s.started || s.g.over) return; s.paused = value; setPausedState(value); }, []);

  const press = useCallback((lane) => {
    const s = run.current;
    if (!s.started) { if (artRef.current) restart(); return; }
    if (s.g.over || s.paused) return;
    s.lastLane = lane;
    s.g = tap(s.g, lane);
  }, [restart]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const dpr = Math.min(globalThis.devicePixelRatio || 1, 2);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    let raf = 0;
    let last = performance.now();
    const frames = { n: 0, sum: 0, prev: last };
    const loop = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const s = run.current;
      const v = s.view;
      if (s.started && !s.paused) {
        let evs = s.g.events;
        if (!s.g.over) { s.g = step({ ...s.g, events: [] }, dt); evs = [...evs, ...s.g.events]; }
        s.g = { ...s.g, events: [] };
        for (const row of s.g.rows) if (row.crumble != null && !v.crumbleInit.has(row.id)) v.crumbleInit.set(row.id, row.crumble + 0.0001);
        for (const e of evs) {
          if (e.type === "hop") miraiSounds.play("jump");
          if (e.type === "land") {
            const p = playerPos(s.g);
            const big = e.combo >= 4;
            miraiSounds.play(big ? "combo" : "land");
            v.landed = 1;
            v.popups.push({ x: p.x, y: p.y - 40, age: 0, text: big ? `x${e.combo + 1}` : "+1" });
            if (!v.reduced) {
              v.dust.push({ x: p.x, y: p.y, age: 0 });
              v.particles.push(...makeParticles(p.x, p.y - 4, (big ? 10 : 5) >> (v.lite ? 1 : 0), { color: big ? "#fbbf24" : "#c4b5fd" }));
              if (big) v.sparks.push({ x: p.x, y: p.y - 50, age: 0 });
            }
          }
        }
        if (s.g.over && !s.defeat) {
          const p = playerPos(s.g);
          s.defeat = { kind: s.g.over, ms: 0 };
          miraiSounds.play("defeat");
          navigator.vibrate?.(60);
          v.flashLane = s.lastLane;
          if (s.g.over === "crumble") { v.hideRow = s.g.cur; if (!v.reduced) v.debris = makeDebris(p.x, p.y); }
        } else if (evs.length) setHud((h) => ({ ...h, score: s.g.score, combo: s.g.combo, over: null, started: true }));
        v.landed = Math.max(0, v.landed - dt * 8);
        v.appear = Math.min(1, v.appear + dt / 0.35);
        v.popups = v.popups.map((q) => ({ ...q, age: q.age + dt * 1.8 })).filter((q) => q.age < 1);
        v.dust = v.dust.map((d) => ({ ...d, age: d.age + dt })).filter((d) => d.age < 0.3);
        v.sparks = v.sparks.map((d) => ({ ...d, age: d.age + dt })).filter((d) => d.age < 0.5);
        v.particles = stepParticles(v.particles, dt);
        v.debris = stepDebris(v.debris, dt);
      }
      // The defeat plays on its own clock (view only): the rules already stopped, nothing is counted twice.
      if (s.defeat && !s.paused) {
        s.defeat.ms += dt * 1000;
        const f = defeatFrame(s.defeat.kind, s.defeat.ms, v.reduced);
        v.defeatFrame = f; v.flash = f.flash; v.slide = s.defeat.kind === "bottom" && !v.reduced ? Math.min(s.defeat.ms * 0.3, 140) : 0;
        if (f.done && !s.reported) {
          s.reported = true;
          const isBest = onOver(s.g.score);
          if (isBest) miraiSounds.play("record");
          setHud({ score: s.g.score, combo: 0, over: s.g.over, started: true, newBest: Boolean(isBest) });
        }
      }
      // Controlled degradation: when frames run long for about a second the run drops the mid parallax layer, the hop trail
      // and half the particles. It never changes the rules; it lasts the run.
      frames.n += 1; frames.sum += now - frames.prev; frames.prev = now;
      if (frames.n >= 45) { if (!v.lite && !v.reduced && frames.sum / frames.n > 24 && !s.paused) v.lite = true; frames.n = 0; frames.sum = 0; }
      // Nothing changes while paused or once the result card is up: draw one last frame and stop repainting.
      const still = s.paused || s.reported;
      if (artRef.current && (!still || !s.stillDrawn)) draw(ctx, s.g, v, artRef.current);
      s.stillDrawn = still;
      // The lane of the platform to tap, exposed for assistive tools and browser tests (written only when it changes).
      const nl = String(s.started && !s.g.over ? nextRow(s.g)?.lane ?? "" : "");
      if (canvas.dataset.nextLane !== nl) canvas.dataset.nextLane = nl;
      const here = s.g.rows.find((r) => r.id === s.g.cur)?.kind ?? "";
      if (canvas.dataset.here !== here) canvas.dataset.here = here;
      const ov = s.defeat?.kind ?? "";
      if (canvas.dataset.over !== ov) canvas.dataset.over = ov;
      if ((canvas.dataset.lite === "1") !== Boolean(v.lite)) canvas.dataset.lite = v.lite ? "1" : "0";
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const onKey = (e) => {
      const k = e.key.toLowerCase();
      if (k === "p") { e.preventDefault(); setPaused(!run.current.paused); return; }
      const lane = KEYS[k];
      if (lane != null && !e.repeat) { e.preventDefault(); press(lane); }
    };
    // Leaving the tab pauses the run; it resumes only when the person asks.
    const onHidden = () => { if (document.hidden) setPaused(true); };
    window.addEventListener("keydown", onKey);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onHidden);
      miraiSounds.dispose(); // frees the decoded audio and the context
    };
  }, [onOver, press, setPaused]);

  const onPointerDown = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    press(Math.max(0, Math.min(LANES - 1, Math.floor(((e.clientX - rect.left) / rect.width) * LANES))));
  };
  const toggleSound = () => {
    if (audible) { miraiSounds.setEnabled(false); return; }
    miraiSounds.setEnabled(true); miraiSounds.setChannel("game", true); miraiSounds.play("tap", { preview: true });
  };
  const card = { backgroundImage: art?.ui?.[hud.over ? "over" : "start"] ? `url("${art.ui[hud.over ? "over" : "start"]}")` : undefined };

  return (
    <div className="relative mx-auto w-full max-w-sm select-none">
      <div className="mb-2 flex items-center justify-between text-sm font-medium">
        <span className="tabular-nums">Saltos {hud.score}{hud.combo >= 4 ? ` · combo ${hud.combo + 1}` : ""}</span>
        <span className="flex items-center gap-1 text-[hsl(var(--muted-foreground))]"><Trophy size={13} aria-hidden /> {best}</span>
        <span className="flex items-center">
          <button type="button" aria-label={paused ? "Reanudar" : "Pausar"} title={paused ? "Reanudar (P)" : "Pausar (P)"} disabled={!hud.started || Boolean(hud.over)} onClick={() => setPaused(!paused)} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] outline-none hover:bg-[hsl(var(--foreground)/0.07)] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45 disabled:cursor-default disabled:opacity-40">
            {paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
          </button>
          <button type="button" aria-label={audible ? "Silenciar" : "Activar sonido"} title={audible ? "Silenciar" : "Activar sonido"} onClick={toggleSound} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] outline-none hover:bg-[hsl(var(--foreground)/0.07)] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45">
            {audible ? <Volume2 size={16} aria-hidden /> : <VolumeX size={16} aria-hidden />}
          </button>
        </span>
      </div>
      <canvas
        ref={canvasRef}
        width={W}
        height={H}
        role="img"
        aria-label="Juego Saltos: toca el carril de la siguiente plataforma para que MirAI salte"
        onPointerDown={onPointerDown}
        className="w-full touch-none rounded-2xl bg-[#0f1226] [aspect-ratio:9/13] max-h-[60dvh]"
      />
      {(!hud.started || hud.over || paused) && (
        <div className="absolute inset-0 top-11 flex items-center justify-center rounded-2xl bg-black/45 px-3 backdrop-blur-[2px]">
          <div style={card} className="flex aspect-[320/190] w-full max-w-[20rem] flex-col items-center justify-center gap-2 bg-contain bg-center bg-no-repeat px-8 text-center text-white" data-testid={paused ? "game-paused" : hud.over ? "game-over" : "game-start"}>
            {hud.over && hud.newBest && art?.ui?.ribbon && <span data-testid="new-best" className="-mt-2 flex h-9 w-40 items-center justify-center bg-contain bg-center bg-no-repeat text-xs font-bold text-[#5b3a00]" style={{ backgroundImage: `url("${art.ui.ribbon}")` }}>Nuevo récord</span>}
            <p className="text-lg font-semibold">{paused ? "En pausa" : hud.over ? `Caíste con ${hud.score} saltos` : "Saltos"}</p>
            <p className="max-w-[15rem] text-xs text-white/75">
              {paused ? "Toca Reanudar para seguir donde ibas." : hud.over ? "Toca para intentarlo otra vez." : "Toca el carril de la siguiente plataforma. Las naranjas se rompen: no te quedes. Teclas: 1-4 o A S D F. P pausa."}
            </p>
            <Button type="button" disabled={!art && !paused} onClick={paused ? () => setPaused(false) : restart} className="gap-1.5">
              {paused ? <Play size={15} aria-hidden /> : hud.over ? <RotateCcw size={15} aria-hidden /> : <Gamepad2 size={15} aria-hidden />}
              {paused ? "Reanudar" : hud.over ? "Otra vez" : art ? "Jugar" : "Cargando..."}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function MiraiGame({ open }) {
  const { userProfile } = useAuth();
  const userId = userProfile?.id;
  const [best, setBest] = useState(() => readBest(userId));
  // -> true when the run set a new personal best.
  const onOver = useCallback((score) => {
    const isBest = saveBest(userId, score);
    if (isBest) { setBest(score); toast.success(`Nuevo récord: ${score} saltos.`); }
    return isBest;
  }, [userId]);
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) setPlaying(false); }}>
      <DialogContent size="md" className="mirai-game-dialog">
        <DialogHeader icon={Gamepad2}>
          <DialogTitle>Saltos</DialogTitle>
          <DialogDescription>Salta de plataforma en plataforma con MirAI. Tu mejor marca se guarda en este dispositivo.</DialogDescription>
        </DialogHeader>
        {open && <GameCanvas onOver={onOver} best={best} />}
      </DialogContent>
    </Dialog>
  );
}
