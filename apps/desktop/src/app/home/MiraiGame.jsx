// "Saltos": MirAI's easter-egg game. Platforms scroll down in four lanes; tap (or click, or press 1-4 / A S D F)
// the lane of the next platform and MirAI hops onto it. MirAI is drawn from the real avatar, with its outfit.
// Rules live in lib/miraiGame.js, sounds in lib/miraiSound.js; this draws, listens and keeps the personal best.
import { useCallback, useEffect, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Gamepad2, RotateCcw, Trophy, Volume2, VolumeX } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, MiraiAvatar } from "@runly/ui";
import { toast } from "sonner";
import { useAuth } from "../../auth/AuthProvider";
import { H, LANES, LANE_W, W, createGame, laneX, nextRow, playerPos, readBest, saveBest, step, tap } from "../../lib/miraiGame";
import { setPlaying, useMiraiCostume } from "../../lib/miraiCostume";
import { isMuted, setMuted, sfx } from "../../lib/miraiSound";

const SPRITE = 68;
const KEYS = { 1: 0, 2: 1, 3: 2, 4: 3, a: 0, s: 1, d: 2, f: 3 };

// The avatar as an image, with the brand color resolved (an image cannot read the page's CSS variables).
function spriteFor(costume, mood) {
  const color = costume.color || getComputedStyle(document.documentElement).getPropertyValue("--brand-primary").trim() || "#7c3aed";
  const svg = renderToStaticMarkup(<MiraiAvatar size={SPRITE * 2} accessory={costume.hat} glasses={costume.glasses} extra={costume.extra} color={costume.color} mood={mood} xmlns="http://www.w3.org/2000/svg" />)
    .replace(/var\(--brand-primary, #7c3aed\)/g, color);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return { img, color };
}

function draw(ctx, g, view) {
  ctx.clearRect(0, 0, W, H);
  for (let l = 0; l < LANES; l += 1) {
    ctx.fillStyle = l % 2 ? "rgba(127,127,160,0.10)" : "rgba(127,127,160,0.05)";
    ctx.fillRect(l * LANE_W, 0, LANE_W, H);
  }
  const target = nextRow(g);
  for (const r of g.rows) {
    const w = LANE_W - 6;
    const frac = r.crumble == null ? 1 : Math.max(r.crumble / 0.9, 0.1);
    const shake = r.crumble != null ? Math.sin(g.t * 60) * 1.5 * (1 - frac) : 0;
    ctx.fillStyle = r.kind === "crumble" ? "#f59e0b" : view.color;
    ctx.globalAlpha = r.kind === "crumble" ? 0.5 + 0.5 * frac : 1;
    ctx.beginPath();
    ctx.roundRect(laneX(r.lane) - w / 2 + shake, r.y - 19, w, 38, 12);
    ctx.fill();
    ctx.globalAlpha = 1;
    if (r === target) {
      ctx.strokeStyle = "rgba(255,255,255,0.85)";
      ctx.lineWidth = 2 + Math.sin(g.t * 10);
      ctx.beginPath();
      ctx.roundRect(laneX(r.lane) - w / 2 - 3, r.y - 22, w + 6, 44, 14);
      ctx.stroke();
    }
    if (r.kind === "crumble") { ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(laneX(r.lane) - 8, r.y - 12); ctx.lineTo(laneX(r.lane) + 2, r.y); ctx.lineTo(laneX(r.lane) - 2, r.y + 12); ctx.stroke(); }
  }
  const p = playerPos(g);
  if (view.img.complete && view.img.naturalWidth) {
    const squash = view.landed > 0 ? 1 - 0.18 * view.landed : 1;
    const h = SPRITE * squash;
    const w = SPRITE / squash ** 0.5;
    ctx.drawImage(view.img, p.x - w / 2, p.y - 19 - h + 6, w, h);
  } else {
    ctx.fillStyle = view.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y - 19 - SPRITE / 2 + 6, SPRITE / 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const pop of view.popups) { ctx.globalAlpha = Math.max(0, 1 - pop.age); ctx.fillStyle = "#fbbf24"; ctx.font = "bold 18px system-ui"; ctx.textAlign = "center"; ctx.fillText(pop.text, pop.x, pop.y - pop.age * 36); }
  ctx.globalAlpha = 1;
}

function GameCanvas({ onOver, best }) {
  const canvasRef = useRef(null);
  const costume = useMiraiCostume();
  const state = useRef({ g: createGame(), started: false, popups: [], landed: 0 });
  const [hud, setHud] = useState({ score: 0, combo: 0, over: null, started: false });
  const [muted, setMutedState] = useState(isMuted());

  const restart = useCallback(() => {
    state.current = { ...state.current, g: createGame(), started: true, popups: [], landed: 0, reported: false };
    setHud({ score: 0, combo: 0, over: null, started: true });
  }, []);

  const press = useCallback((lane) => {
    const s = state.current;
    if (!s.started) { restart(); return; }
    if (s.g.over) return;
    s.g = tap(s.g, lane);
  }, [restart]);

  useEffect(() => {
    const ctx = canvasRef.current.getContext("2d");
    const { img, color } = spriteFor(costume, "happy");
    let raf = 0;
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const s = state.current;
      if (s.started && !document.hidden) {
        // Events from taps (hop / fall) wait in the state until this frame; the rules reset them each step.
        let evs = s.g.events;
        if (!s.g.over) {
          s.g = step({ ...s.g, events: [] }, dt);
          evs = [...evs, ...s.g.events];
        }
        s.g = { ...s.g, events: [] };
        for (const e of evs) {
          if (e.type === "hop") sfx.hop();
          if (e.type === "land") {
            sfx.land(e.combo);
            s.landed = 1;
            const p = playerPos(s.g);
            s.popups.push({ x: p.x, y: p.y - 40, age: 0, text: e.combo >= 4 ? `x${e.combo + 1}` : "+1" });
          }
          if (e.type === "fall") { sfx.fall(); navigator.vibrate?.(60); }
        }
        if (evs.length) setHud({ score: s.g.score, combo: s.g.combo, over: s.g.over, started: true });
        if (s.g.over && !s.reported) { s.reported = true; setHud({ score: s.g.score, combo: 0, over: s.g.over, started: true }); onOver(s.g.score); }
      }
      s.landed = Math.max(0, s.landed - dt * 8);
      s.popups = s.popups.map((p) => ({ ...p, age: p.age + dt * 1.8 })).filter((p) => p.age < 1);
      draw(ctx, s.g, { img, color, popups: s.popups, landed: s.landed });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const onKey = (e) => { const lane = KEYS[e.key.toLowerCase()]; if (lane != null && !e.repeat) { e.preventDefault(); press(lane); } };
    window.addEventListener("keydown", onKey);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("keydown", onKey); };
  }, [onOver, costume, press]);

  const onPointerDown = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    press(Math.max(0, Math.min(LANES - 1, Math.floor(((e.clientX - rect.left) / rect.width) * LANES))));
  };

  return (
    <div className="relative mx-auto w-full max-w-sm select-none">
      <div className="mb-2 flex items-center justify-between text-sm font-medium">
        <span className="tabular-nums">Saltos {hud.score}{hud.combo >= 4 ? ` · combo ${hud.combo + 1}` : ""}</span>
        <span className="flex items-center gap-1 text-[hsl(var(--muted-foreground))]"><Trophy size={13} aria-hidden /> {best}</span>
        <button
          type="button"
          aria-label={muted ? "Activar sonido" : "Silenciar"}
          title={muted ? "Activar sonido" : "Silenciar"}
          onClick={() => { setMuted(!muted); setMutedState(!muted); }}
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] outline-none hover:bg-[hsl(var(--foreground)/0.07)] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/45"
        >
          {muted ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />}
        </button>
      </div>
      <canvas
        ref={canvasRef}
        width={W}
        height={H}
        role="img"
        aria-label="Juego Saltos: toca el carril de la siguiente plataforma para que MirAI salte"
        onPointerDown={onPointerDown}
        className="w-full touch-none rounded-2xl bg-[hsl(var(--background))] [aspect-ratio:9/13] max-h-[60dvh]"
      />
      {(!hud.started || hud.over) && (
        <div className="absolute inset-0 top-11 flex flex-col items-center justify-center gap-3 rounded-2xl bg-[hsl(var(--background)/0.8)] px-6 text-center backdrop-blur-sm">
          <p className="text-lg font-semibold">{hud.over ? `Caíste con ${hud.score} saltos` : "Saltos"}</p>
          <p className="max-w-[17rem] text-sm text-[hsl(var(--muted-foreground))]">
            {hud.over ? "Toca para intentarlo otra vez." : "Toca el carril de la siguiente plataforma para que MirAI salte. Las naranjas se rompen: no te quedes. Teclas: 1-4 o A S D F."}
          </p>
          <Button type="button" onClick={restart} className="gap-1.5">{hud.over ? <RotateCcw size={15} aria-hidden /> : <Gamepad2 size={15} aria-hidden />}{hud.over ? "Otra vez" : "Jugar"}</Button>
        </div>
      )}
    </div>
  );
}

export default function MiraiGame({ open }) {
  const { userProfile } = useAuth();
  const userId = userProfile?.id;
  const [best, setBest] = useState(() => readBest(userId));
  const onOver = useCallback((score) => {
    if (saveBest(userId, score)) { setBest(score); sfx.record(); toast.success(`Nuevo récord: ${score} saltos.`); }
  }, [userId]);
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) setPlaying(false); }}>
      <DialogContent size="md">
        <DialogHeader icon={Gamepad2}>
          <DialogTitle>Saltos</DialogTitle>
          <DialogDescription>Salta de plataforma en plataforma con MirAI. Tu mejor marca se guarda en este dispositivo.</DialogDescription>
        </DialogHeader>
        {open && <GameCanvas onOver={onOver} best={best} />}
      </DialogContent>
    </Dialog>
  );
}
