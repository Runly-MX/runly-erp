// Runly Bump lab (F02): the engine inside Runly Games. Full viewport on the Radix Dialog primitive (Orbit pattern): a
// swipe never closes it, Escape/P/Back pause. The sim (apps/shared/games/bump) advances by fixed 60 Hz ticks whatever the
// display rate; the renderer only reads it. Everything created here (RAF, listeners, images, layers, canvas backing
// store) is released on close.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Dialog, DialogPortal } from "@runly/ui";
import { LayoutGrid, Pause, Play, SlidersHorizontal, X } from "lucide-react";
import "./bump.css";
import { DT } from "../../../../shared/games/bump/constants.js";
import { collapseRing, create, restoreArena, setInput, step, takeEvents, toggleTile } from "../../../../shared/games/bump/sim.js";
import { tilesAt } from "../../../../shared/games/bump/arena.js";
import { botInput, createBot } from "../../../../shared/games/bump/bots.js";
import { createFixedStep } from "../shared/fixedStep.js";
import { createFrameStats } from "../shared/frameStats.js";
import { createImageCache } from "../shared/imageCache.js";
import { CHARACTERS, QUALITIES } from "./catalog.js";
import { artPaths, imageUrl, loadManifest, releaseManifests } from "./assets.js";
import { createRenderer } from "./render/renderer.js";
import { clearControls, createControls, frameOf, isGameKey, keyDown, keyUp } from "./controls.js";
import TouchControls from "./TouchControls.jsx";
import LabPanel from "./LabPanel.jsx";

const IDS = CHARACTERS.map((c) => c.id);
const TIER_DPR = { ultra: 1, high: 1, balanced: 0.85, low: 0.7 };
const prefersReduced = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const coarse = () => globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;
const DEFAULTS = { character: "splash", count: 5, rivals: "mixed", behaviour: "wander", crystal: true, autoCollapse: false, respawn: true, quality: "auto", frameCap: 0, framing: false, inspector: { collisions: false, pivots: false, vectors: false, tiles: false } };

function participants(s) {
  return Array.from({ length: s.count }, (_, i) => ({
    characterId: i === 0 ? s.character : s.rivals === "same" ? s.character : IDS[(IDS.indexOf(s.character) + i) % IDS.length],
    name: i === 0 ? "Tú" : `Prueba ${i + 1}`,
  }));
}

export default function BumpLab({ open, onExit, onClose }) {
  const reduced = useMemo(prefersReduced, []);
  const [settings, setSettings] = useState(() => ({ ...DEFAULTS, touch: coarse() }));
  const set = useCallback((patch) => setSettings((s) => ({ ...s, ...patch })), []);
  const [phase, setPhase] = useState("loading"); // loading | play | pause
  const [panel, setPanel] = useState(() => (globalThis.innerWidth ?? 0) >= 900);
  const [wide, setWide] = useState(() => (globalThis.innerWidth ?? 0) >= 900);
  const [stats, setStats] = useState({ tick: 0, simS: 0, realS: 0, ratio: 1, fps: 0, p95: 0, tier: "ultra", quality: "-", images: 0, decodedMB: "0", tiles: 37, sudden: "no" });
  const [backArm, setBackArm] = useState(0);
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const settingsRef = useRef(settings); settingsRef.current = settings;

  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const [canvasEl, setCanvasEl] = useState(null);
  const bindCanvas = useCallback((el) => { canvasRef.current = el; setCanvasEl(el); }, []);
  const cacheRef = useRef(null); if (!cacheRef.current) cacheRef.current = createImageCache(imageUrl);
  const rendererRef = useRef(null); if (!rendererRef.current) rendererRef.current = createRenderer();
  const controlsRef = useRef(null); if (!controlsRef.current) controlsRef.current = createControls();
  const art = useRef({ arena: { img: null, man: null }, sky: null, chars: {} });
  const run = useRef(null);
  const statsRef = useRef(createFrameStats());
  const camRef = useRef(null);

  // Effective quality: auto = light on small viewports or once frameStats has degraded.
  const [tierNow, setTierNow] = useState("ultra");
  const tierRef = useRef("ultra");
  const quality = settings.quality !== "auto" ? settings.quality
    : Math.min(globalThis.innerWidth ?? 1000, globalThis.innerHeight ?? 1000) < 540 || tierNow === "balanced" || tierNow === "low" ? "light" : "standard";

  const reset = useCallback(() => {
    const s = settingsRef.current;
    const st = create({ seed: 2026, participants: participants(s), crystal: s.crystal, autoCollapseTicks: s.autoCollapse ? 480 : 0, respawn: s.respawn });
    run.current = {
      st, prev: new Map(), fixed: createFixedStep({ dt: DT, maxFrame: 0.25, maxSteps: 16 }), view: { hits: new Map(), impulses: [] },
      bots: st.players.slice(1).map((p) => createBot(p.slot, 2026, s.behaviour)), simTicks0: 0, realMs: 0, worldMs: 0,
    };
    clearControls(controlsRef.current);
  }, []);

  // A new match when the participants or rules change; graphics and inspector changes keep the match.
  useEffect(() => { reset(); }, [reset, settings.character, settings.count, settings.rivals, settings.crystal, settings.respawn]);
  useEffect(() => { if (run.current) run.current.st.config.autoCollapseTicks = settings.autoCollapse ? 480 : 0; if (run.current && settings.autoCollapse) run.current.st.collapse.next = run.current.st.tick + 480; }, [settings.autoCollapse]);
  useEffect(() => { if (run.current) run.current.bots.forEach((b) => { b.behaviour = settings.behaviour; }); }, [settings.behaviour]);

  // Art for the characters on the field at the chosen quality; the rest is released.
  useEffect(() => {
    let alive = true;
    const ids = participants(settings).map((p) => p.characterId);
    const paths = artPaths(ids, quality);
    const cache = cacheRef.current;
    Promise.all([Promise.all(paths.images.map((p) => cache.load(p))), Promise.all(paths.manifests.map(loadManifest))]).then(([imgs, mans]) => {
      if (!alive) return;
      cache.retain(new Set(paths.images));
      const uniq = [...new Set(ids)];
      art.current = {
        arena: { img: imgs[0], man: mans[0] }, sky: imgs[1],
        chars: Object.fromEntries(uniq.map((id, i) => [id, { img: imgs[2 + i], man: mans[1 + i] }])),
        quality,
      };
      setPhase((p) => (p === "loading" ? "play" : p));
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quality, settings.character, settings.count, settings.rivals]);

  const pause = useCallback(() => { if (phaseRef.current === "play") { setPhase("pause"); clearControls(controlsRef.current); } }, []);
  const resume = useCallback(() => { if (phaseRef.current === "pause") { run.current?.fixed.reset(); setPhase("play"); stageRef.current?.focus(); } }, []);

  const tick = useCallback(() => {
    const r = run.current;
    const st = r.st;
    for (const p of st.players) r.prev.set(p.slot, { x: p.x, y: p.y });
    setInput(st, 0, frameOf(controlsRef.current));
    for (const b of r.bots) setInput(st, b.slot, botInput(b, st));
    step(st);
    const now = performance.now();
    for (const e of takeEvents(st)) {
      if (e.type === "hit" || e.type === "blocked") { r.view.hits.set(e.target, { kind: e.type, at: now }); r.view.hits.set(e.by, { kind: "blocked", at: now }); r.view.impulses.push({ ...e, at: now }); }
      if (e.type === "clash") { r.view.hits.set(e.a, { kind: "clash", at: now }); r.view.hits.set(e.b, { kind: "clash", at: now }); }
    }
    if (r.view.impulses.length > 16) r.view.impulses.splice(0, r.view.impulses.length - 16);
  }, []);

  useEffect(() => {
    if (!open || !canvasEl) return undefined;
    const canvas = canvasEl;
    const ctx = canvas.getContext("2d", { alpha: false });
    let raf = 0, last = performance.now(), lastDrawn = 0, frames = 0, fpsAt = performance.now(), fps = 0, uiAt = 0;
    const cost = createFrameStats({ budgetMs: Infinity, warmupMs: 0 }); // JS + canvas commands per frame, reported only
    const fit = () => {
      const q = art.current.quality ?? "standard";
      const dpr = Math.min(globalThis.devicePixelRatio || 1, QUALITIES[q].dprCap) * TIER_DPR[statsRef.current.tier()];
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    };
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const cap = settingsRef.current.frameCap;
      if (cap && now - lastDrawn < 1000 / cap - 1) return; // demo of a slow display: real time keeps flowing into the accumulator
      lastDrawn = now;
      const c0 = performance.now();
      const elapsed = (now - last) / 1000;
      last = now;
      const r = run.current;
      if (!r) return;
      const tier = statsRef.current.push(elapsed * 1000);
      if (tier !== tierRef.current) { tierRef.current = tier; setTierNow(tier); }
      if (phaseRef.current === "play") {
        r.fixed.advance(elapsed, () => { tick(); });
        r.realMs += Math.min(elapsed, 0.25) * 1000;
        r.worldMs += elapsed * 1000;
      }
      fit();
      if (canvas.width > 1) {
        const ratio = canvas.width / Math.max(1, canvas.clientWidth);
        camRef.current = rendererRef.current.render(ctx, {
          st: r.st, prev: r.prev, alpha: phaseRef.current === "play" ? Math.min(1, r.fixed.alpha()) : 1, art: art.current, view: r.view,
          opts: { reduced, effects: !reduced && statsRef.current.tier() !== "low", inspector: settingsRef.current.inspector, me: 0, frame: settingsRef.current.framing ? { insets: {} } : undefined, nowMs: now, worldMs: r.worldMs },
          width: canvas.width, height: canvas.height, ratio,
        });
      }
      cost.push(performance.now() - c0);
      frames++;
      if (now - fpsAt >= 1000) { fps = Math.round((frames * 1000) / (now - fpsAt)); frames = 0; fpsAt = now; }
      const st = r.st;
      const ds = canvas.dataset;
      const setD = (k, v) => { if (ds[k] !== v) ds[k] = v; };
      const p0 = st.players[0];
      setD("phase", phaseRef.current); setD("tick", String(st.tick)); setD("ratio", (r.realMs ? (st.tick * DT * 1000) / r.realMs : 1).toFixed(3));
      setD("alive", String(st.players.filter((p) => p.alive && p.state !== "falling").length)); setD("players", String(st.players.length));
      setD("tiles", String(st.arena.tiles.filter((t) => t.state !== "gone").length)); setD("sudden", st.sudden.active ? "1" : "0"); setD("crystal", st.arena.crystal.state);
      setD("quality", art.current.quality ?? ""); setD("p0", `${p0.x.toFixed(3)},${p0.y.toFixed(3)},${p0.state}`); setD("tier", statsRef.current.tier());
      setD("ready", art.current.chars[p0.characterId]?.img ? "1" : "0");
      if (now - uiAt > 250) {
        uiAt = now;
        const s = statsRef.current.summary();
        const cache = cacheRef.current;
        setStats({ tick: st.tick, simS: st.tick * DT, realS: r.realMs / 1000, ratio: r.realMs ? (st.tick * DT * 1000) / r.realMs : 1, fps, p95: s.p95, tier: s.tier, quality: art.current.quality ?? "-", images: cache.stats().ready, decodedMB: (cache.decodedBytes() / 1048576).toFixed(1), tiles: st.arena.tiles.filter((t) => t.state !== "gone").length, sudden: st.sudden.active ? "sí" : "no" });
        setD("p95", String(s.p95)); setD("decoded", String(cache.decodedBytes())); setD("costP95", String(cost.summary().p95)); setD("costAvg", String(cost.summary().avg)); setD("fps", String(fps));
      }
    };
    raf = requestAnimationFrame(loop);
    const onHidden = () => { if (document.hidden) pause(); };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", pause);
    window.addEventListener("blur", pause);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("blur", pause);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, canvasEl, pause, tick, reduced]);

  // Keyboard focus on the stage once the Bumpies are ready.
  useEffect(() => { if (phase === "play") stageRef.current?.focus(); }, [phase]);

  useEffect(() => {
    const onResize = () => setWide(window.innerWidth >= 900);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // The app behind the full-viewport game is not painted while it is open: on software compositing (WebKit, phones
  // without GPU raster) every frame otherwise recomposites the whole Home under the canvas.
  useEffect(() => {
    const root = document.getElementById("root");
    if (!root) return undefined;
    const prev = root.style.visibility;
    root.style.visibility = "hidden";
    return () => { root.style.visibility = prev; };
  }, []);

  // Final release.
  useEffect(() => () => {
    cacheRef.current?.dispose();
    rendererRef.current?.release();
    releaseManifests();
    run.current = null;
    const c = canvasRef.current;
    if (c) { c.width = 0; c.height = 0; }
  }, []);

  const onKeyDown = (e) => {
    if (e.target.closest?.("[data-bump-panel]")) return;
    if ((e.key === "p" || e.key === "P") && !e.repeat) { e.preventDefault(); if (phase === "play") pause(); else resume(); return; }
    if (!isGameKey(e.code)) return;
    e.preventDefault();
    if (!e.repeat && phase === "play") keyDown(controlsRef.current, e.code);
  };
  const onKeyUp = (e) => { if (isGameKey(e.code)) keyUp(controlsRef.current, e.code); };
  const onCanvasPointer = (e) => {
    stageRef.current?.focus();
    if (!settings.inspector.tiles || !camRef.current || !run.current) return;
    const c = canvasRef.current, rect = c.getBoundingClientRect(), k = c.width / rect.width;
    const [x, y] = camRef.current.toWorld((e.clientX - rect.left) * k, (e.clientY - rect.top) * k);
    const hit = tilesAt(run.current.st.arena, x, y);
    if (hit.length) toggleTile(run.current.st, hit[0]);
  };

  const commands = {
    onCollapse: () => run.current && collapseRing(run.current.st),
    onRestore: () => run.current && restoreArena(run.current.st),
    onReset: () => { reset(); stageRef.current?.focus(); },
    onTogglePause: () => (phase === "play" ? pause() : resume()),
    onStep: () => { if (phaseRef.current === "pause" && run.current) tick(); },
  };
  const showTouch = settings.touch && phase !== "loading";

  return (
    <Dialog open={open} rearm={backArm} onOpenChange={(v) => { if (v) return; if (phaseRef.current === "play") { pause(); setBackArm((n) => n + 1); } else onClose(); }}>
      <DialogPortal>
        <DialogPrimitive.Content
          aria-describedby="bump-desc"
          onEscapeKeyDown={(e) => { e.preventDefault(); if (phase === "play") pause(); }}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className={`bump-root fixed inset-0 z-50 flex outline-none ${wide ? "flex-row" : "flex-col"}`}
        >
          <DialogPrimitive.Title className="sr-only">Runly Bump, laboratorio</DialogPrimitive.Title>
          <p id="bump-desc" className="sr-only">Laboratorio del motor de Runly Bump. Muévete con WASD o las flechas, Espacio embiste (Bump), E o Mayús se protege (Brace). P o Escape pausan.</p>
          <div ref={stageRef} tabIndex={-1} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onContextMenu={(e) => e.preventDefault()} className="bump-stage relative min-h-0 min-w-0 flex-1 outline-none">
            <canvas ref={bindCanvas} onPointerDown={onCanvasPointer} className="absolute inset-0 h-full w-full" role="img" aria-label="Arena Crystal Islands del laboratorio de Runly Bump" data-testid="bump-canvas" />
            <div className="bump-hud pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2">
              <div className="bump-chip pointer-events-auto whitespace-nowrap">
                <span className="font-semibold">Runly Bump</span>
                <span className="text-white/65 max-[440px]:hidden">Laboratorio</span>
              </div>
              <div className="pointer-events-auto flex items-center gap-2">
                <button type="button" className="bump-icon-btn" onClick={phase === "play" ? pause : resume} disabled={phase === "loading"} aria-label={phase === "play" ? "Pausar" : "Reanudar"} data-testid="bump-pause">{phase === "play" ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}</button>
                <button type="button" className="bump-icon-btn" onClick={() => setPanel((v) => !v)} aria-label={panel ? "Ocultar ajustes del laboratorio" : "Mostrar ajustes del laboratorio"} aria-expanded={panel} data-testid="bump-panel-toggle"><SlidersHorizontal size={18} aria-hidden /></button>
                <button type="button" className="bump-icon-btn" onClick={onExit} aria-label="Volver a los juegos"><LayoutGrid size={18} aria-hidden /></button>
                <button type="button" className="bump-icon-btn" onClick={onClose} aria-label="Cerrar Runly Bump" data-testid="bump-close"><X size={18} aria-hidden /></button>
              </div>
            </div>
            {phase === "loading" && <p className="absolute inset-0 flex items-center justify-center text-sm text-white/80" role="status">Cargando Bumpies…</p>}
            {phase === "pause" && (
              <div className="bump-paused pointer-events-none absolute inset-x-0 flex justify-center" data-testid="bump-paused">
                <p className="bump-chip" role="status">En pausa · P para seguir</p>
              </div>
            )}
            {showTouch && <TouchControls controls={controlsRef.current} disabled={phase !== "play"} />}
          </div>
          {panel && (
            <aside data-bump-panel className={wide ? "dark bump-aside w-80 shrink-0 overflow-y-auto" : "dark bump-sheet absolute inset-x-0 bottom-0 z-10 max-h-[62%] overflow-y-auto"} aria-label="Ajustes del laboratorio">
              <LabPanel settings={settings} set={set} stats={stats} paused={phase === "pause"} {...commands} />
            </aside>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
