// "Chispas": MirAI's easter-egg game. Drag (or arrow keys / A-D) to move MirAI under the falling sparks,
// grab hearts, dodge the bugs. Works with touch: the canvas owns its gestures (touch-action none).
// Rules live in lib/miraiGame.js; this draws them and keeps the personal best on the device.
import { useCallback, useEffect, useRef, useState } from "react";
import { Gamepad2, RotateCcw, Trophy } from "lucide-react";
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@runly/ui";
import { toast } from "sonner";
import { useAuth } from "../../auth/AuthProvider";
import { H, MAX_LIVES, PLAYER_R, PLAYER_Y, W, createGame, readBest, saveBest, step } from "../../lib/miraiGame";
import { setPlaying, useMiraiCostume } from "../../lib/miraiCostume";

const brand = () => getComputedStyle(document.documentElement).getPropertyValue("--brand-primary").trim() || "#7c3aed";

function drawStar(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i += 1) {
    const a = (Math.PI / 4) * i - Math.PI / 2;
    const rad = i % 2 ? r * 0.45 : r;
    ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
}

function drawGame(ctx, g, color, look, costume, popups) {
  ctx.clearRect(0, 0, W, H);
  for (const it of g.items) {
    if (it.type === "spark") drawStar(ctx, it.x, it.y, it.r, "#fbbf24");
    else if (it.type === "heart") { ctx.fillStyle = "#f43f5e"; ctx.font = "26px system-ui"; ctx.textAlign = "center"; ctx.fillText("♥", it.x, it.y + 9); }
    else { ctx.fillStyle = "#334155"; ctx.beginPath(); ctx.arc(it.x, it.y, it.r - 2, 0, 7); ctx.fill(); ctx.fillStyle = "#f43f5e"; ctx.fillRect(it.x - 6, it.y - 3, 4, 4); ctx.fillRect(it.x + 2, it.y - 3, 4, 4); }
  }
  // MirAI: brand orb, glass visor, eyes that look toward the nearest falling thing.
  const x = g.x;
  const grad = ctx.createRadialGradient(x - 8, PLAYER_Y - 10, 4, x, PLAYER_Y, PLAYER_R);
  grad.addColorStop(0, "#ffffffaa"); grad.addColorStop(0.25, color); grad.addColorStop(1, color);
  ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(x, PLAYER_Y, PLAYER_R, 0, 7); ctx.fill();
  ctx.fillStyle = "#f5f6fb"; ctx.beginPath(); ctx.roundRect(x - 15, PLAYER_Y - 6, 30, 16, 8); ctx.fill();
  ctx.fillStyle = "#1f2340";
  ctx.fillRect(x - 8 + look, PLAYER_Y - 2, 4, 7); ctx.fillRect(x + 4 + look, PLAYER_Y - 2, 4, 7);
  if (costume.hat) { ctx.font = "22px system-ui"; ctx.textAlign = "center"; ctx.fillText({ party: "🎉", santa: "🎅", crown: "👑", tophat: "🎩" }[costume.hat], x, PLAYER_Y - PLAYER_R + 2); }
  if (costume.glasses) { ctx.font = "16px system-ui"; ctx.textAlign = "center"; ctx.fillText(costume.glasses === "shades" ? "😎" : "👓", x, PLAYER_Y + 6); }
  for (const p of popups) { ctx.globalAlpha = Math.max(0, 1 - p.age); ctx.fillStyle = p.color; ctx.font = "bold 16px system-ui"; ctx.textAlign = "center"; ctx.fillText(p.text, p.x, p.y - p.age * 28); }
  ctx.globalAlpha = 1;
}

function GameCanvas({ onOver, best }) {
  const canvasRef = useRef(null);
  const [view, setView] = useState({ score: 0, lives: MAX_LIVES, combo: 0, over: false, started: false });
  const state = useRef({ g: createGame(), target: W / 2, started: false, keys: new Set(), popups: [] });
  const costume = useMiraiCostume();

  const restart = useCallback(() => {
    state.current = { ...state.current, g: createGame(), started: true, popups: [] };
    setView({ score: 0, lives: MAX_LIVES, combo: 0, over: false, started: true });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    const color = brand();
    let raf = 0;
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const s = state.current;
      if (s.started && !s.g.over && !document.hidden) {
        const dir = (s.keys.has("ArrowRight") || s.keys.has("d") ? 1 : 0) - (s.keys.has("ArrowLeft") || s.keys.has("a") ? 1 : 0);
        if (dir) s.target = Math.max(0, Math.min(W, s.g.x + dir * 260));
        const next = step(s.g, dt, s.target);
        for (const e of next.events) {
          s.popups.push({ x: e.x, y: e.y, age: 0, text: e.type === "catch" ? `+${10 * Math.max(next.combo, 1)}` : e.type === "life" ? "+1" : "− 1", color: e.type === "hit" ? "#f43f5e" : "#fbbf24" });
          if (e.type === "hit") navigator.vibrate?.(60);
        }
        s.g = next;
        if (next.events.length || next.over) setView({ score: next.score, lives: next.lives, combo: next.combo, over: next.over, started: true });
        if (next.over) onOver(next.score);
      }
      s.popups = s.popups.map((p) => ({ ...p, age: p.age + dt * 1.6 })).filter((p) => p.age < 1);
      const nearest = s.g.items.reduce((a, b) => (!a || b.y > a.y ? b : a), null);
      drawGame(ctx, s.g, color, nearest ? Math.max(-3, Math.min(3, (nearest.x - s.g.x) / 40)) : 0, costume, s.popups);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const onKey = (e) => { if (e.type === "keydown") state.current.keys.add(e.key); else state.current.keys.delete(e.key); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onKey); };
  }, [onOver, costume]);

  const move = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    state.current.target = ((e.clientX - rect.left) / rect.width) * W;
  };

  return (
    <div className="relative mx-auto w-full max-w-sm select-none">
      <div className="mb-2 flex items-center justify-between text-sm font-medium">
        <span className="tabular-nums">Puntos {view.score}{view.combo > 1 ? ` · x${view.combo}` : ""}</span>
        <span aria-label={`${view.lives} vidas`}>{Array.from({ length: MAX_LIVES }, (_, i) => (i < view.lives ? "♥" : "♡")).join(" ")}</span>
        <span className="flex items-center gap-1 text-[hsl(var(--muted-foreground))]"><Trophy size={13} aria-hidden /> {best}</span>
      </div>
      <canvas
        ref={canvasRef}
        width={W}
        height={H}
        role="img"
        aria-label="Juego Chispas: mueve a MirAI para atrapar las chispas"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); move(e); if (!state.current.started) restart(); }}
        onPointerMove={move}
        className="w-full touch-none rounded-2xl bg-[linear-gradient(180deg,hsl(var(--muted)/0.5),hsl(var(--background)))] [aspect-ratio:3/4] max-h-[62dvh]"
      />
      {(!view.started || view.over) && (
        <div className="absolute inset-0 top-8 flex flex-col items-center justify-center gap-3 rounded-2xl bg-[hsl(var(--background)/0.78)] text-center backdrop-blur-sm">
          <p className="text-lg font-semibold">{view.over ? `Fin: ${view.score} puntos` : "Chispas"}</p>
          <p className="max-w-[16rem] text-sm text-[hsl(var(--muted-foreground))]">{view.over ? "Toca para jugar otra vez." : "Arrastra para mover a MirAI. Atrapa las chispas y los corazones, esquiva los bichos."}</p>
          <Button type="button" onClick={restart} className="gap-1.5">{view.over ? <RotateCcw size={15} aria-hidden /> : <Gamepad2 size={15} aria-hidden />}{view.over ? "Otra vez" : "Jugar"}</Button>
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
    if (saveBest(userId, score)) { setBest(score); toast.success(`Nuevo récord: ${score} puntos.`); }
  }, [userId]);
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) setPlaying(false); }}>
      <DialogContent size="md">
        <DialogHeader icon={Gamepad2}>
          <DialogTitle>Chispas</DialogTitle>
          <DialogDescription>Un juego rápido con MirAI. Tu mejor marca se guarda en este dispositivo.</DialogDescription>
        </DialogHeader>
        {open && <GameCanvas onOver={onOver} best={best} />}
      </DialogContent>
    </Dialog>
  );
}
