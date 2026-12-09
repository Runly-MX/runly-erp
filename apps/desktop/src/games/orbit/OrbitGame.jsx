// MirAI Orbit: the full-viewport game shell (menu, tutorial, play, pause, defeat, record, wardrobe, HUD). The rules are in
// engine.js, the drawing in render.js. Full viewport on purpose: the app's Dialog is a draggable bottom sheet on phones,
// and a swipe must never close a run. Same Radix dialog primitive (focus trap, aria-modal); Escape pauses instead of closing.
// Everything the run creates (RAF, listeners, AudioContext, images, canvas backing store) is released on close.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Dialog, DialogPortal } from "@runly/ui";
import { Gauge, LayoutGrid, Pause, Play, RotateCcw, Shirt, Sparkles, Trophy, Volume2, VolumeX, X, Zap } from "lucide-react";
import "./orbit.css";
import { useAuth } from "../../auth/AuthProvider";
import { useActiveCompany } from "../../company/ActiveCompanyProvider";
import { useMiraiCostume } from "../../lib/miraiCostume";
import { miraiSounds, useMiraiSoundPrefs } from "../../lib/mirai/soundsBrowser";
import { createGameStore } from "../shared/gameStore.js";
import { createFixedStep } from "../shared/fixedStep.js";
import { createFrameStats } from "../shared/frameStats.js";
import { DT, ENERGY, MAGNET_FLIGHTS, PRACTICE, REGIONS, aim, create, launch, step, takeEvents } from "./engine.js";
import { ACCESSORY_ART, CORE_ART, REGION_ART, SUIT_ART, assetUrl, createImageCache } from "./assets.js";
import { createView, qualityOf, releaseRenderCaches, render, stepView, viewEvents } from "./render.js";
import { flightSprite } from "./character.js";
import { SUITS, resolveLook } from "./suit.js";
import { createOrbitAudio } from "./audio.js";
import OrbitWardrobe from "./OrbitWardrobe.jsx";

const REGION_NAMES = { cradle: "Cuna Estelar", crystal: "Nebulosa de Cristal", solar: "Corona Solar" };
const DEFEAT_TEXT = { energy: "MirAI se quedó sin energía.", lost: "MirAI se perdió en el espacio.", asteroid: "Un asteroide se cruzó en el camino.", comet: "Un cometa alcanzó a MirAI.", blackHole: "El agujero negro atrapó a MirAI." };
const prefersReduced = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const LAUNCH_KEYS = new Set([" ", "Enter", "ArrowUp", "w", "W"]);

function coachText(s, practiceStart) {
  if (!practiceStart || s.practice <= 0) return null;
  if (s.mode === "flight") return "¡Bien! Las estrellas y cristales del camino suman puntos.";
  if (s.visited === 0) return aim(s).ready ? "¡Ahora! Toca para impulsarte." : "MirAI gira alrededor del planeta. Espera a que llegue al arco turquesa.";
  if (s.visited === 1) return aim(s).ready ? "Toca justo en la marca dorada: captura perfecta." : "La marca dorada dentro del arco es la captura perfecta: más puntos y energía.";
  return "Un salto más de práctica. Después, la energía empieza a contar.";
}

export default function OrbitGame({ open, onExit, onClose }) {
  const { userProfile } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  const costume = useMiraiCostume();
  const prefs = useMiraiSoundPrefs();
  const audible = prefs.enabled && prefs.channels.game;
  const store = useMemo(() => createGameStore("orbit", { companyId: activeCompanyId, userId: userProfile?.id }), [activeCompanyId, userProfile?.id]);
  const reduced = useMemo(prefersReduced, []);

  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  // The Radix portal mounts its content after the first commit: the loop starts once the canvas exists.
  const [canvasEl, setCanvasEl] = useState(null);
  const bindCanvas = useCallback((el) => { canvasRef.current = el; setCanvasEl(el); }, []);
  const artRef = useRef(null);
  if (!artRef.current) artRef.current = createImageCache();
  const audioRef = useRef(null);
  if (!audioRef.current) audioRef.current = createOrbitAudio(miraiSounds);
  useEffect(() => { audioRef.current?.applyVolume(); }, [prefs.volume, prefs.mix?.effects, prefs.mix?.music]);
  const run = useRef(null);

  const [phase, setPhase] = useState("loading"); // loading | menu | play | pause | over
  const [progress, setProgress] = useState(0);
  const [wardrobe, setWardrobe] = useState(false);
  const [lookPrefs, setLookPrefs] = useState(() => store.prefs());
  const look = useMemo(() => resolveLook(lookPrefs, costume.color), [lookPrefs, costume.color]);
  const [best, setBest] = useState(() => store.best());
  const [hud, setHud] = useState({ score: 0, energy: 100, combo: 0, region: 0, shield: false, magnet: 0, warp: 0, coach: null });
  const [notice, setNotice] = useState(null);
  const [result, setResult] = useState(null);
  const [backArm, setBackArm] = useState(0);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => { setBest(store.best()); setLookPrefs(store.prefs()); }, [store]);

  // Art: core + first region + suit, then the other regions in the background.
  useEffect(() => {
    const art = artRef.current;
    let alive = true;
    const first = [...CORE_ART, ...REGION_ART("cradle"), ...SUIT_ART(look.suit), ...ACCESSORY_ART(look.accessory)];
    let done = 0;
    Promise.all(first.map((p) => art.load(p).then(() => { done += 1; if (alive) setProgress(done / first.length); }))).then(() => {
      if (!alive) return;
      setPhase((p) => (p === "loading" ? "menu" : p));
      art.loadAll([...REGION_ART("crystal"), ...REGION_ART("solar")]);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Suit/accessory art and the recolored flight pose follow the look.
  const [flightReady, setFlightReady] = useState(0);
  useEffect(() => {
    const art = artRef.current;
    let alive = true;
    Promise.all([...SUIT_ART(look.suit), ...ACCESSORY_ART(look.accessory), "character/flight.webp"].map((p) => art.load(p))).then(() => {
      if (!alive) return;
      art.set(`flight:${look.suit}`, flightSprite(art.get("character/flight.webp"), look.suit));
      setFlightReady((n) => n + 1);
    });
    if (run.current?.view) run.current.view.look = { ...run.current.view.look, suit: look.suit, accessory: look.accessory };
    return () => { alive = false; };
  }, [look.suit, look.accessory]);
  useEffect(() => { if (wardrobe) artRef.current.loadAll(SUITS.flatMap((s) => SUIT_ART(s.id))); }, [wardrobe]);

  // suit: null = follow the MirAI color again (an undefined value is dropped when stored).
  const changeLook = useCallback((patch) => {
    store.savePrefs(patch.suit === null ? { ...patch, suit: undefined } : patch);
    setLookPrefs(store.prefs());
  }, [store]);

  const startRun = useCallback(() => {
    const practice = store.flag("tutorial") ? 0 : PRACTICE;
    const s = create((Math.random() * 0xffffffff) >>> 0, { practice });
    // Each run measures afresh from the top tier: a slow moment in a previous run does not cost this one its quality.
    const stats = createFrameStats();
    const view = createView({ reduced, tier: stats.tier() });
    view.look = { ...view.look, suit: look.suit, accessory: look.accessory };
    run.current = { s, view, fixed: createFixedStep({ dt: DT }), stats, practiceStart: practice > 0, reported: false };
    setResult(null);
    setNotice(practice ? null : { text: REGION_NAMES.cradle, key: Date.now() });
    setPhase("play");
    audioRef.current.setAmbient("cradle");
    stageRef.current?.focus();
  }, [store, reduced, look.suit, look.accessory]);

  const pause = useCallback(() => {
    if (phaseRef.current !== "play") return;
    setPhase("pause");
    audioRef.current.play("pause");
    audioRef.current.suspend();
  }, []);
  const resume = useCallback(() => {
    if (phaseRef.current !== "pause") return;
    run.current?.fixed.reset();
    setPhase("play");
    audioRef.current.play("resume");
    audioRef.current.setAmbient(REGIONS[run.current?.s.region ?? 0]);
    stageRef.current?.focus();
  }, []);
  const doLaunch = useCallback(() => {
    if (phaseRef.current !== "play" || !run.current) return;
    launch(run.current.s);
  }, []);

  // The frame loop: one RAF for the life of the dialog. Steps the rules only while playing; repaints menus too (the
  // backdrop keeps drifting behind them) but stops repainting once paused.
  useEffect(() => {
    if (!open || !canvasEl) return undefined;
    const canvas = canvasEl;
    const ctx = canvas.getContext("2d", { alpha: false });
    let raf = 0, last = performance.now(), hudAt = 0, stillDrawn = false;
    let frameN = 0;
    const cost = createFrameStats({ budgetMs: Infinity, warmupMs: 0 }); // the loop's own work per frame (JS + canvas commands), reported only
    if (!run.current) { const s = create(2026, { practice: 1e9 }); run.current = { s, view: { ...createView({ reduced }), anchor: 0.56 }, fixed: createFixedStep({ dt: DT }), stats: createFrameStats(), demo: true }; run.current.view.look = { ...run.current.view.look, suit: look.suit, accessory: look.accessory }; }
    const fit = () => {
      const r = run.current;
      const dpr = Math.min(globalThis.devicePixelRatio || 1, qualityOf(r?.stats.tier()).dprMax);
      const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; stillDrawn = false; }
    };
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    const loop = (now) => {
      const c0 = performance.now();
      const elapsed = (now - last) / 1000;
      last = now;
      const r = run.current;
      const ph = phaseRef.current;
      const tier = r.stats.push(elapsed * 1000);
      if (tier !== r.view.tier) { r.view.tier = tier; fit(); canvas.dataset.tierLog = `${tier} at ${r.s.time.toFixed(1)}s planet ${r.s.visited} phase ${ph}`; }
      if (ph === "play") {
        r.fixed.advance(elapsed, (dt) => { step(r.s, dt); return r.s.mode !== "defeat"; });
        const events = takeEvents(r.s);
        if (events.length) {
          viewEvents(r.view, r.s, events);
          for (const e of events) {
            audioRef.current.play(e.type);
            if (e.type === "region") { audioRef.current.setAmbient(e.region); setNotice({ text: REGION_NAMES[e.region], key: now }); }
            if (e.type === "shield") setNotice({ text: "Escudo: absorbe un choque", key: now });
            if (e.type === "magnet") setNotice({ text: `Imán: ${MAGNET_FLIGHTS} vuelos atraen premios`, key: now });
            if (e.type === "warp") setNotice({ text: "Tiempo lento", key: now });
            if (e.type === "lowEnergy") setNotice({ text: "Energía baja: captura planetas para recargar", key: now });
            if (e.type === "practiceDone") { store.setFlag("tutorial"); setNotice({ text: "¡Listo! Ahora la energía cuenta", key: now }); }
            if (e.type === "perfect" && e.combo >= 2) setNotice({ text: `¡Perfecta! x${e.combo}`, key: now });
            if (e.type === "retry") setNotice({ text: "Casi. Inténtalo otra vez", key: now });
          }
        }
        stepView(r.view, r.s, Math.min(elapsed, 0.1));
        if (r.view.defeat && r.view.defeat.age > (reduced ? 0.4 : 1.3) && !r.reported) {
          r.reported = true;
          const record = store.saveBest(r.s.score);
          if (record) { setBest(r.s.score); audioRef.current.play("record"); }
          setResult({ score: r.s.score, visited: r.s.visited, cause: r.s.over, record, stats: { ...r.s.stats } });
          audioRef.current.stopAll();
          setPhase("over");
        }
        if (now - hudAt > 90 || events.length) {
          hudAt = now;
          const s = r.s;
          setHud((h) => {
            const next = { score: s.score, energy: Math.round(s.energy), combo: s.combo, region: s.region, shield: s.shield, magnet: Math.max(0, s.magnet - (s.mode === "flight" ? 1 : 0)), warp: Math.ceil(s.warp), coach: coachText(s, r.practiceStart) };
            return Object.keys(next).some((k) => next[k] !== h[k]) ? next : h;
          });
        }
      } else if (ph !== "pause" && ph !== "over") {
        // Menu: MirAI keeps circling the first planet behind it (a practice state, so nothing drains or ends).
        if (r.demo) r.fixed.advance(elapsed, (dt) => { step(r.s, dt); });
        stepView(r.view, r.s, Math.min(elapsed, 0.1));
      }
      const still = ph === "pause" || ph === "over";
      const art = artRef.current;
      if ((!still || !stillDrawn) && canvas.width) render(ctx, r.view, art, r.s, { cw: canvas.width, ch: canvas.height, ratio: canvas.width / Math.max(1, canvas.clientWidth), flight: art.get(`flight:${r.view.look.suit}`) ?? art.get("character/flight.webp") });
      stillDrawn = still;
      // Read-only state for assistive tools and browser tests (no global debug handle).
      const a = r.s.mode === "orbit" ? aim(r.s) : null;
      const ds = canvas.dataset;
      const set = (k, v) => { if (ds[k] !== v) ds[k] = v; };
      set("phase", ph); set("mode", r.s.mode); set("ready", a?.ready ? "1" : "0"); set("perfect", a?.perfect ? "1" : "0");
      set("visited", String(r.s.visited)); set("score", String(r.s.score)); set("tier", r.view.tier);
      cost.push(performance.now() - c0);
      if (++frameN % 30 === 0) { set("p95", String(r.stats.summary().p95)); set("costP95", String(cost.summary().p95)); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    const onHidden = () => { if (document.hidden) { pause(); audioRef.current.suspend(); } };
    const onPageHide = () => { pause(); audioRef.current.suspend(); };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    // Focus lost without hiding the page (iOS notification center, alt-tab): a timing game pauses too.
    window.addEventListener("blur", pause);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("blur", pause);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, canvasEl, pause, store, reduced]);

  // Final release when the game unmounts.
  useEffect(() => () => {
    audioRef.current?.dispose();
    artRef.current?.dispose();
    releaseRenderCaches();
    run.current = null;
    const c = canvasRef.current;
    if (c) { c.width = 0; c.height = 0; }
  }, []);

  const onKeyDown = (e) => {
    if (wardrobe) return;
    if (LAUNCH_KEYS.has(e.key) && phase === "play") { e.preventDefault(); if (!e.repeat) doLaunch(); return; }
    if ((e.key === "p" || e.key === "P") && (phase === "play" || phase === "pause")) { e.preventDefault(); if (phase === "play") pause(); else resume(); }
  };
  const onStagePointer = (e) => {
    if (phase !== "play" || e.button > 0) return;
    if (e.target.closest("button")) return;
    e.preventDefault();
    doLaunch();
  };
  const toggleSound = () => {
    if (audible) { miraiSounds.setEnabled(false); audioRef.current.stopAll(); return; }
    miraiSounds.setEnabled(true); miraiSounds.setChannel("game", true);
    audioRef.current.applyVolume();
    if (phase === "play") audioRef.current.setAmbient(REGIONS[run.current?.s.region ?? 0]);
    audioRef.current.play("star");
  };

  const energyTone = hud.energy < ENERGY.low ? "low" : hud.energy < 50 ? "mid" : "ok";
  const logo = assetUrl("branding/logo.svg");
  const showMenu = phase === "menu" || phase === "loading";

  return (
    // The Back gesture (BackDismissRoot) pauses a run in progress instead of closing it, and keeps catching Back while
    // the run is paused (re-armed history entry): leaving a run takes a button, never an accidental gesture.
    <Dialog open={open} rearm={backArm} onOpenChange={(v) => { if (v) return; const ph = phaseRef.current; if (wardrobe) { setWardrobe(false); setBackArm((n) => n + 1); } else if (ph === "play" || ph === "pause") { pause(); setBackArm((n) => n + 1); } else onClose(); }}>
      <DialogPortal>
        <DialogPrimitive.Content
          aria-describedby="orbit-desc"
          onEscapeKeyDown={(e) => { e.preventDefault(); if (wardrobe) setWardrobe(false); else if (phase === "play") pause(); }}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className="orbit-root fixed inset-0 z-50 outline-none"
        >
          <DialogPrimitive.Title className="sr-only">MirAI Orbit</DialogPrimitive.Title>
          <p id="orbit-desc" className="sr-only">Juego: MirAI orbita planetas. Toca la pantalla o pulsa Espacio cuando MirAI esté en el arco turquesa para impulsarlo al siguiente planeta. P o Escape pausan.</p>
          <div ref={stageRef} tabIndex={-1} onKeyDown={onKeyDown} onPointerDown={onStagePointer} onContextMenu={(e) => e.preventDefault()} className="orbit-stage absolute inset-0 outline-none">
            <canvas ref={bindCanvas} className="absolute inset-0 h-full w-full" data-flight={flightReady} role="img" aria-label="Partida de MirAI Orbit" />
            <div className="orbit-vignette pointer-events-none absolute inset-0" aria-hidden />

            {/* HUD */}
            {(phase === "play" || phase === "pause") && (
              <div className="orbit-hud pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 px-3">
                <div className="orbit-panel pointer-events-auto flex min-w-0 items-center gap-3 rounded-2xl px-3 py-2.5 min-[360px]:gap-4 min-[360px]:px-4">
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold tracking-[0.14em] text-white/60 uppercase">Puntos</p>
                    <p className="text-lg leading-tight font-bold text-white tabular-nums min-[360px]:text-xl" data-testid="orbit-score">{hud.score.toLocaleString("es-MX")}</p>
                  </div>
                  <div className="w-20 min-[360px]:w-28 sm:w-40">
                    <p className="flex items-center gap-1 text-[10px] font-semibold tracking-[0.14em] text-white/60 uppercase"><Zap size={11} aria-hidden /> Energía</p>
                    <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/12" role="meter" aria-label="Energía" aria-valuemin={0} aria-valuemax={100} aria-valuenow={hud.energy}>
                      <div className={`orbit-energy orbit-energy-${energyTone} h-full rounded-full`} style={{ width: `${hud.energy}%` }} />
                    </div>
                  </div>
                </div>
                <div className="pointer-events-auto flex items-center gap-2">
                  {hud.shield && <span className="orbit-chip" title="Escudo activo">Escudo</span>}
                  {hud.magnet > 0 && <span className="orbit-chip" title="Imán activo">Imán {hud.magnet}</span>}
                  {hud.warp > 0 && <span className="orbit-chip" title="Tiempo lento">Lento {hud.warp}s</span>}
                  <button type="button" onClick={toggleSound} aria-label={audible ? "Silenciar" : "Activar sonido"} className="orbit-icon-btn">{audible ? <Volume2 size={18} aria-hidden /> : <VolumeX size={18} aria-hidden />}</button>
                  <button type="button" onClick={phase === "play" ? pause : resume} aria-label={phase === "play" ? "Pausar" : "Reanudar"} className="orbit-icon-btn">{phase === "play" ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}</button>
                </div>
              </div>
            )}
            {phase === "play" && notice && <p key={notice.key} className="orbit-notice pointer-events-none absolute inset-x-0 text-center text-sm font-semibold text-white" role="status">{notice.text}</p>}
            {phase === "play" && hud.coach && <p className="orbit-coach pointer-events-none absolute inset-x-4 mx-auto max-w-sm rounded-2xl px-4 py-3 text-center text-sm text-white" role="status">{hud.coach}</p>}
            {phase === "play" && !hud.coach && <p className="orbit-hint pointer-events-none absolute inset-x-0 text-center text-xs text-white/55">Toca o pulsa Espacio en el arco turquesa</p>}

            {/* Menu */}
            {showMenu && !wardrobe && (
              <div className="orbit-overlay orbit-menu absolute inset-0 flex flex-col items-center justify-between px-6">
                <div className="flex flex-col items-center gap-2 pt-6">
                  {logo && <img src={logo} alt="MirAI Orbit" className="orbit-logo w-64 max-w-[78vw]" draggable={false} />}
                  <p className="max-w-xs text-center text-sm text-white/75">Una órbita. Un impulso. Un universo por descubrir.</p>
                </div>
                <div className="flex w-full max-w-xs flex-col gap-2.5 pb-4">
                  <button type="button" disabled={phase === "loading"} onClick={startRun} className="orbit-btn orbit-btn-primary" data-testid="orbit-start">
                    {phase === "loading" ? `Cargando ${Math.round(progress * 100)}%` : <><Play size={18} aria-hidden /> {store.flag("tutorial") ? "Jugar" : "Jugar con tutorial"}</>}
                  </button>
                  <button type="button" disabled={phase === "loading"} onClick={() => setWardrobe(true)} className="orbit-btn"><Shirt size={17} aria-hidden /> Personalizar</button>
                  <p className="flex items-center justify-center gap-1.5 pt-1 text-xs text-white/60"><Trophy size={13} aria-hidden /> Tu récord: <span className="font-semibold text-white tabular-nums" data-testid="orbit-best">{best.toLocaleString("es-MX")}</span></p>
                </div>
              </div>
            )}

            {/* Pause */}
            {phase === "pause" && !wardrobe && (
              <div className="orbit-overlay absolute inset-0 flex items-center justify-center px-6" data-testid="orbit-paused">
                <div className="orbit-panel flex w-full max-w-xs flex-col gap-2.5 rounded-2xl p-5">
                  <h2 className="text-center text-lg font-semibold text-white">Expedición en pausa</h2>
                  <button type="button" onClick={resume} className="orbit-btn orbit-btn-primary" autoFocus><Play size={18} aria-hidden /> Continuar</button>
                  <button type="button" onClick={() => setWardrobe(true)} className="orbit-btn"><Shirt size={17} aria-hidden /> Personalizar</button>
                  <button type="button" onClick={startRun} className="orbit-btn"><RotateCcw size={17} aria-hidden /> Reiniciar</button>
                  <button type="button" onClick={onExit} className="orbit-btn"><LayoutGrid size={17} aria-hidden /> Volver a los juegos</button>
                </div>
              </div>
            )}

            {/* Defeat / record */}
            {phase === "over" && result && !wardrobe && (
              <div className="orbit-overlay absolute inset-0 flex items-center justify-center px-6" data-testid={result.record ? "orbit-record" : "orbit-over"}>
                <div className="orbit-panel flex w-full max-w-xs flex-col items-center gap-3 rounded-2xl p-5 text-center">
                  {result.record ? (
                    <>
                      <img src={assetUrl("character/celebrate.webp")} alt="" className="orbit-celebrate -mt-16 h-28 w-28" draggable={false} />
                      <p className="flex items-center gap-1.5 text-xs font-semibold tracking-[0.14em] text-[#ffdc75] uppercase"><Sparkles size={14} aria-hidden /> Nuevo récord</p>
                    </>
                  ) : <h2 className="text-lg font-semibold text-white">Fin de la expedición</h2>}
                  <p className="text-4xl font-bold text-white tabular-nums">{result.score.toLocaleString("es-MX")}</p>
                  <p className="text-sm text-white/70">{DEFEAT_TEXT[result.cause] ?? ""}</p>
                  <dl className="grid w-full grid-cols-3 gap-2 text-center text-xs text-white/60">
                    <div className="rounded-md bg-white/6 py-2"><dt>Planetas</dt><dd className="text-base font-semibold text-white tabular-nums">{result.visited}</dd></div>
                    <div className="rounded-md bg-white/6 py-2"><dt>Perfectas</dt><dd className="text-base font-semibold text-white tabular-nums">{result.stats.perfects}</dd></div>
                    <div className="rounded-md bg-white/6 py-2"><dt>Combo</dt><dd className="text-base font-semibold text-white tabular-nums">{result.stats.maxCombo}</dd></div>
                  </dl>
                  <p className="flex items-center gap-1.5 text-xs text-white/60"><Gauge size={13} aria-hidden /> Récord: <span className="font-semibold text-white tabular-nums">{best.toLocaleString("es-MX")}</span></p>
                  <button type="button" onClick={startRun} className="orbit-btn orbit-btn-primary w-full" autoFocus data-testid="orbit-again"><RotateCcw size={17} aria-hidden /> Jugar otra vez</button>
                  <button type="button" onClick={() => setWardrobe(true)} className="orbit-btn w-full"><Shirt size={17} aria-hidden /> Personalizar</button>
                  <button type="button" onClick={onExit} className="orbit-btn w-full"><LayoutGrid size={17} aria-hidden /> Volver a los juegos</button>
                </div>
              </div>
            )}

            {wardrobe && (
              <div className="orbit-overlay absolute inset-0 flex items-center justify-center p-4">
                <OrbitWardrobe art={artRef.current} look={look} miraiColor={costume.color} reduced={reduced} onChange={changeLook} onClose={() => setWardrobe(false)} />
              </div>
            )}

            {phase !== "play" && phase !== "pause" && !wardrobe && (
              <button type="button" onClick={onClose} aria-label="Cerrar MirAI Orbit" className="orbit-icon-btn orbit-close absolute right-3">
                <X size={18} aria-hidden />
              </button>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
