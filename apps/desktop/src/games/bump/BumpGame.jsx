// Runly Bump: Último en pie (F03) and its online rooms (F04). Setup -> match -> results over the pure mode in apps/shared;
// online, the same loop draws the server's match (prediction + interpolation in online/onlineSession.js) and never pauses. Full viewport on the Radix Dialog primitive like Orbit and the lab: a swipe never closes it, Escape/P/Back
// pause. The sim advances in fixed 60 Hz ticks whatever the display rate; the renderer and the HUD only read it. One
// loop, one set of listeners and one image cache live as long as the dialog: a rematch swaps the match object only.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Button, Dialog, DialogPortal } from "@runly/ui";
import { LayoutGrid, Pause, Play, Volume2, VolumeX, X } from "lucide-react";
import "./bump.css";
import { useAuth } from "../../auth/AuthProvider";
import { useActiveCompany } from "../../company/ActiveCompanyProvider";
import { miraiSounds, useMiraiSoundPrefs } from "../../lib/mirai/soundsBrowser";
import { createGameStore } from "../shared/gameStore.js";
import { createFrameStats } from "../shared/frameStats.js";
import { createImageCache } from "../shared/imageCache.js";
import { CHARACTERS, QUALITIES } from "./catalog.js";
import { artPaths, imageUrl, loadManifest, releaseManifests } from "./assets.js";
import { createRenderer } from "./render/renderer.js";
import { clearControls, createControls, frameOf, isGameKey, keyDown, keyUp } from "./controls.js";
import { createBumpAudio } from "./audio.js";
import { cleanSetup, createRun, hudKey, hudOf, tickRun, viewEvent } from "./match.js";
import TouchControls from "./TouchControls.jsx";
import Setup from "./hud/Setup.jsx";
import Results from "./hud/Results.jsx";
import { Countdown, RoundBanner, Scoreboard, StatusChip } from "./hud/MatchHud.jsx";
import BumpLab from "./BumpLab.jsx";
import { runly } from "../../lib/runly";
import { createBumpConnection } from "./online/connection.js";
import { createOnlineSession } from "./online/onlineSession.js";
import { ConnectionChip, OnlineEntry, OnlineLobby } from "./online/OnlineLobby.jsx";
import { peekPendingInvite, takePendingInvite } from "./online/invite.js";

const TIER_DPR = { ultra: 1, high: 1, balanced: 0.85, low: 0.7 };
const prefersReduced = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const coarse = () => globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;
const labsOn = () => { if (import.meta.env?.DEV) return true; try { return globalThis.localStorage?.getItem("runly.games.labs") === "1"; } catch { return false; } };
const PORTRAIT_QUALITY = "light";
const IDS = CHARACTERS.map((c) => c.id);

const apiError = (err, fallback) => err?.body?.error ?? err?.data?.error ?? (typeof err?.message === "string" && !/^HTTP|fetch/i.test(err.message) ? err.message : fallback);

export default function BumpGame({ open, onExit, onClose }) {
  const { userProfile, session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const store = useMemo(() => createGameStore("bump", { companyId: activeCompanyId, userId: userProfile?.id }), [activeCompanyId, userProfile?.id]);
  const reducedAuto = useMemo(prefersReduced, []);
  const prefs = useMiraiSoundPrefs();
  const audible = prefs.enabled && prefs.channels.game;
  const audioRef = useRef(null); if (!audioRef.current) audioRef.current = createBumpAudio(miraiSounds);
  const [setup, setSetup] = useState(() => cleanSetup(store.prefs().setup));
  const set = useCallback((patch) => setSetup((s) => { const next = cleanSetup({ ...s, ...patch }); store.savePrefs({ setup: next }); return next; }), [store]);
  const reduced = setup.reduced ?? reducedAuto;
  const reducedRef = useRef(reduced); reducedRef.current = reduced;

  const inviteRef = useRef(undefined); if (inviteRef.current === undefined) inviteRef.current = peekPendingInvite(); // invitation link, read by MiraiGameHost
  const [screen, setScreen] = useState(() => (inviteRef.current ? "online" : "setup")); // setup | online | match | lab
  const onlineRef = useRef(null); // createOnlineSession while in a room
  const [net, setNet] = useState(null); // its { status, reason, room, me }
  const [netBusy, setNetBusy] = useState(false);
  const [netError, setNetError] = useState(null);
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  const [hud, setHud] = useState(null);
  const [backArm, setBackArm] = useState(0);
  const [portraits, setPortraits] = useState({});
  const pausedRef = useRef(paused); pausedRef.current = paused;
  const readyRef = useRef(false); readyRef.current = ready;
  const screenRef = useRef(screen); screenRef.current = screen;

  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const resumeRef = useRef(null);
  const [canvasEl, setCanvasEl] = useState(null);
  const bindCanvas = useCallback((el) => { canvasRef.current = el; setCanvasEl(el); }, []);
  const cacheRef = useRef(null); if (!cacheRef.current) cacheRef.current = createImageCache(imageUrl);
  const rendererRef = useRef(null); if (!rendererRef.current) rendererRef.current = createRenderer();
  const controlsRef = useRef(null); if (!controlsRef.current) controlsRef.current = createControls();
  const statsRef = useRef(createFrameStats());
  const art = useRef({ arena: { img: null, man: null }, sky: null, chars: {}, quality: null });
  const run = useRef(null);
  const recorded = useRef(false);
  const [tierNow, setTierNow] = useState("ultra");
  const tierRef = useRef("ultra");

  const quality = setup.quality !== "auto" ? setup.quality
    : Math.min(globalThis.innerWidth ?? 1000, globalThis.innerHeight ?? 1000) < 540 || tierNow === "balanced" || tierNow === "low" ? "light" : "standard";

  // Portraits for setup and results: the light atlas of every character (small), kept while the game is open.
  const portraitPaths = useMemo(() => artPaths(IDS, PORTRAIT_QUALITY), []);
  useEffect(() => {
    let alive = true;
    const cache = cacheRef.current;
    const chars = portraitPaths.images.slice(2);
    Promise.all([Promise.all(chars.map((p) => cache.load(p))), Promise.all(portraitPaths.manifests.slice(1).map(loadManifest))]).then(([imgs, mans]) => {
      if (alive) setPortraits(Object.fromEntries(IDS.map((id, i) => [id, { img: imgs[i], man: mans[i] }])));
    });
    return () => { alive = false; };
  }, [portraitPaths]);

  // Match art at the effective quality; swapped in only once loaded, so a quality change never blanks the arena.
  const matchPeople = run.current?.online ? net?.room?.participants : run.current?.st?.mode.participants;
  const ids = matchPeople?.map((p) => p.characterId).join(",") ?? "";
  useEffect(() => {
    if (screen !== "match" || !ids) return undefined;
    let alive = true;
    const chars = ids.split(",");
    const paths = artPaths(chars, quality);
    const cache = cacheRef.current;
    Promise.all([Promise.all(paths.images.map((p) => cache.load(p))), Promise.all(paths.manifests.map(loadManifest))]).then(([imgs, mans]) => {
      if (!alive) return;
      cache.retain(new Set([...paths.images, ...portraitPaths.images.slice(2)]));
      const uniq = [...new Set(chars)];
      art.current = { arena: { img: imgs[0], man: mans[0] }, sky: imgs[1], chars: Object.fromEntries(uniq.map((id, i) => [id, { img: imgs[2 + i], man: mans[1 + i] }])), quality };
      setReady(true);
    });
    return () => { alive = false; };
  }, [screen, quality, ids, portraitPaths]);

  const start = useCallback(() => {
    run.current = createRun(setup);
    recorded.current = false;
    clearControls(controlsRef.current);
    setReady(art.current.quality !== null && run.current.st.mode.participants.every((p) => art.current.chars[p.characterId]));
    setHud(hudOf(run.current.st));
    setPaused(false);
    setScreen("match");
  }, [setup]);

  const pause = useCallback(() => {
    if (run.current?.online) return; // an online match never pauses (spec §5)
    if (screenRef.current !== "match" || pausedRef.current || run.current?.st.mode.phase === "matchEnd") return;
    clearControls(controlsRef.current);
    audioRef.current.suspend();
    setPaused(true);
  }, []);
  const resume = useCallback(() => { run.current?.fixed.reset(); setPaused(false); stageRef.current?.focus(); }, []);
  const toSetup = useCallback(() => { run.current = null; setPaused(false); setHud(null); setScreen("setup"); }, []);

  // Online room: one session per room; its room messages move the screen between lobby and match.
  const leaveRoom = useCallback((toScreen = "online") => {
    onlineRef.current?.leave(); onlineRef.current = null;
    if (run.current?.online) run.current = null;
    setNet(null); setHud(null); setScreen(toScreen);
  }, []);
  const enterRoom = useCallback((code) => {
    onlineRef.current?.dispose();
    const games = runly.games;
    const session = createOnlineSession({
      connect: (onMessage, onStatus) => createBumpConnection({
        getTicket: () => games.ticket(code, token).catch((err) => { throw Object.assign(new Error(apiError(err, "No se pudo entrar a la sala.")), { status: err?.status ?? 0 }); }),
        socketUrl: (wsPath) => games.socketUrl(wsPath), onMessage, onStatus,
      }),
    });
    onlineRef.current = session;
    setNet(session.state);
    session.subscribe((v) => setNet(v));
  }, [token]);
  const createRoom = useCallback(async () => {
    setNetBusy(true); setNetError(null);
    try { const out = await runly.games.createRoom(token); enterRoom(out.code); } catch (err) { setNetError(apiError(err, "No se pudo crear la sala.")); }
    setNetBusy(false);
  }, [token, enterRoom]);
  useEffect(() => { if (inviteRef.current && token && !onlineRef.current) { const code = takePendingInvite() ?? inviteRef.current; inviteRef.current = null; enterRoom(code); } }, [token, enterRoom]);
  const phase = net?.room?.phase;
  useEffect(() => {
    const s = onlineRef.current;
    if (!s) return;
    if (phase === "playing" || phase === "ended") {
      if (run.current !== s) { run.current = s; setReady(false); setHud(null); clearControls(controlsRef.current); }
      setScreen("match");
    } else if (phase === "lobby") { if (run.current === s) run.current = null; setHud(null); setScreen("online"); }
  }, [phase]);
  useEffect(() => { if (net?.status === "closed") { run.current = run.current?.online ? null : run.current; setScreen("online"); setNetError(net.reason); onlineRef.current?.dispose(); onlineRef.current = null; setNet(null); } }, [net?.status, net?.reason]);
  useEffect(() => () => onlineRef.current?.leave(), []);

  useEffect(() => { if (paused) resumeRef.current?.focus(); }, [paused]);
  useEffect(() => { if (screen === "match" && ready && !paused) stageRef.current?.focus(); }, [screen, ready, paused]);

  const onMatchEnd = useCallback((e) => {
    if (recorded.current) return;
    recorded.current = true;
    const prev = store.read().stats ?? {};
    const wins = (prev.wins | 0) + (e.winner === 0 ? 1 : 0);
    store.merge({ stats: { played: (prev.played | 0) + 1, wins } });
    store.saveBest(wins);
  }, [store]);

  // The loop: one per open dialog and canvas. Pause, results and setup only stop the ticks.
  useEffect(() => {
    if (!open || !canvasEl) return undefined;
    const canvas = canvasEl;
    const ctx = canvas.getContext("2d", { alpha: false });
    let raf = 0, last = performance.now(), key = "", cd = 0, frames = 0, fpsAt = last;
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
      const elapsed = (now - last) / 1000;
      last = now;
      const r = run.current;
      if (!r || screenRef.current !== "match") return;
      const tier = statsRef.current.push(elapsed * 1000);
      if (tier !== tierRef.current) { tierRef.current = tier; setTierNow(tier); }
      const live = readyRef.current && !pausedRef.current;
      if (live) {
        r.fixed.advance(elapsed, () => {
          if (r.online) { r.tick(frameOf(controlsRef.current)); return; }
          for (const e of tickRun(r, frameOf(controlsRef.current), now)) { audioRef.current.event(e); if (e.type === "matchEnd") onMatchEnd(e); }
        });
        r.realMs += Math.min(elapsed, 0.25) * 1000;
        r.worldMs += elapsed * 1000;
      }
      if (r.online) {
        for (const e of r.drain()) { audioRef.current.event(e, r.slot ?? -1); viewEvent(r, e, now); }
        if (!r.compose(now)) return;
      }
      fit();
      if (canvas.width > 1) {
        rendererRef.current.render(ctx, {
          st: r.st, prev: r.prev, alpha: live && !r.online ? Math.min(1, r.fixed.alpha()) : 1, art: art.current, view: r.view,
          opts: { reduced: reducedRef.current, effects: statsRef.current.tier() !== "low", inspector: {}, nowMs: now, worldMs: r.worldMs },
          width: canvas.width, height: canvas.height, ratio: canvas.width / Math.max(1, canvas.clientWidth),
        });
      }
      const h = hudOf(r.st);
      const k = hudKey(h);
      if (k !== key) { if (live && h.phase === "countdown" && h.countdown !== cd) audioRef.current.play("tick"); cd = h.countdown; key = k; setHud(h); }
      frames++;
      const ds = canvas.dataset;
      const setD = (n, v) => { if (ds[n] !== v) ds[n] = v; };
      setD("phase", r.st.mode.phase); setD("round", String(r.st.mode.round)); setD("standing", String(h.standing)); setD("players", String(h.total));
      setD("tick", String(r.st.mode.tick)); setD("paused", pausedRef.current ? "1" : "0"); setD("ready", readyRef.current ? "1" : "0");
      const p0 = r.st.players[r.online ? Math.max(0, r.slot ?? 0) : 0];
      setD("p0", `${p0.x.toFixed(3)},${p0.y.toFixed(3)},${p0.state}`);
      setD("quality", art.current.quality ?? ""); setD("ratio", (r.realMs ? (r.st.mode.tick * 1000) / 60 / r.realMs : 1).toFixed(3));
      if (now - fpsAt >= 1000) { setD("fps", String(Math.round((frames * 1000) / (now - fpsAt)))); setD("p95", String(statsRef.current.summary().p95)); frames = 0; fpsAt = now; }
    };
    raf = requestAnimationFrame(loop);
    const onHidden = () => { if (run.current?.online) run.current.setHidden(document.hidden); else if (document.hidden) pause(); };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", pause);
    window.addEventListener("blur", pause);
    globalThis.__bumpLoops = (globalThis.__bumpLoops ?? 0) + 1; // verification: live loops, must stay 1 across rematches
    return () => {
      globalThis.__bumpLoops -= 1;
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", pause);
      window.removeEventListener("blur", pause);
    };
  }, [open, canvasEl, pause, onMatchEnd]);

  // The app behind the full-viewport game is not painted while it is open (software compositing cost, see BumpLab).
  // The lab hides it on its own: two owners would restore each other's value in the wrong order on close.
  useEffect(() => {
    const root = document.getElementById("root");
    if (!root || screen === "lab") return undefined;
    const prev = root.style.visibility;
    root.style.visibility = "hidden";
    return () => { root.style.visibility = prev; };
  }, [screen === "lab"]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => {
    cacheRef.current?.dispose();
    audioRef.current?.dispose();
    rendererRef.current?.release();
    releaseManifests();
    run.current = null;
    const c = canvasRef.current;
    if (c) { c.width = 0; c.height = 0; }
  }, []);

  const onKeyDown = (e) => {
    if (screen !== "match" || e.target.closest?.("[data-bump-overlay]")) return;
    if ((e.key === "p" || e.key === "P") && !e.repeat && !online) { e.preventDefault(); if (paused) resume(); else pause(); return; }
    if (!isGameKey(e.code)) return;
    e.preventDefault();
    if (!e.repeat && !paused) keyDown(controlsRef.current, e.code);
  };
  const onKeyUp = (e) => { if (isGameKey(e.code)) keyUp(controlsRef.current, e.code); };

  const toggleSound = () => {
    if (audible) { miraiSounds.setEnabled(false); audioRef.current.stopAll(); return; }
    miraiSounds.setEnabled(true); miraiSounds.setChannel("game", true);
  };

  if (screen === "lab") return <BumpLab open onExit={() => setScreen("setup")} onClose={onClose} />;

  const online = !!run.current?.online;
  const me = online ? (run.current.slot ?? -1) : 0;
  const st = run.current?.st;
  const participants = (online ? net?.room?.participants?.map((p, slot) => (slot === me ? { ...p, name: `${p.name} (tú)` } : p)) : st?.mode.participants) ?? [];
  const serverResult = online && net?.room?.phase === "ended" && net.room.result ? { winner: net.room.result.winnerSlot, standings: net.room.result.standings } : null;
  const matchEnd = online ? !!serverResult : st?.mode.phase === "matchEnd";
  const inMatch = screen === "match" && st;
  const showTouch = inMatch && ready && coarse() && !matchEnd && (!online || (me >= 0 && !hud?.out?.[me]));
  const close = () => { if (onlineRef.current) leaveRoom(); onClose(); };
  const exit = () => { if (onlineRef.current) leaveRoom(); onExit(); };

  return (
    <Dialog open={open} rearm={backArm} onOpenChange={(v) => { if (v) return; if (inMatch && !matchEnd && (online || !paused)) { pause(); setBackArm((n) => n + 1); } else close(); }}>
      <DialogPortal>
        <DialogPrimitive.Content
          aria-describedby="bump-desc"
          onEscapeKeyDown={(e) => { if (!inMatch || matchEnd) return; e.preventDefault(); if (online) return; if (paused) resume(); else pause(); }}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className="bump-root fixed inset-0 z-50 flex outline-none"
          data-screen={screen}
        >
          <DialogPrimitive.Title className="sr-only">Runly Bump, último en pie</DialogPrimitive.Title>
          <p id="bump-desc" className="sr-only">Empuja a los demás Bumpies fuera de la isla. Muévete con WASD o las flechas, Espacio embiste (Bump), E o Mayús se protege (Brace). P o Escape pausan.</p>
          <div ref={stageRef} tabIndex={-1} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onContextMenu={(e) => e.preventDefault()} className="bump-stage relative min-h-0 min-w-0 flex-1 outline-none">
            <canvas ref={bindCanvas} onPointerDown={() => stageRef.current?.focus()} className="absolute inset-0 h-full w-full" role="img" aria-label="Arena Crystal Islands" data-testid="bump-canvas" />
            {screen === "setup" && <Setup setup={setup} set={set} portraits={portraits} reducedAuto={reducedAuto} onPlay={start} onOnline={() => { setNetError(null); setScreen("online"); }} onLab={() => setScreen("lab")} showLab={labsOn()} />}
            {screen === "online" && !net?.room && <OnlineEntry busy={netBusy || !!net} error={netError} onCreate={createRoom} onJoin={(code) => { setNetError(null); enterRoom(code); }} onBack={() => setScreen("setup")} />}
            {screen === "online" && net?.room && <OnlineLobby room={net.room} me={net.me} portraits={portraits} send={(m) => onlineRef.current?.send(m)} onLeave={() => leaveRoom()} onInvite={async (ids) => { try { return (await runly.games.invite(net.room.code, ids, token)).invited; } catch { return 0; } }} />}
            <div className="bump-hud pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2">
              {inMatch && hud ? (
                <div className="flex min-w-0 flex-col items-start gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5"><StatusChip hud={hud} />{online && <ConnectionChip status={net?.status} rtt={onlineRef.current?.conn.stats.rtt} />}</div>
                  <Scoreboard hud={hud} participants={participants} />
                </div>
              ) : net ? <ConnectionChip status={net.status} rtt={onlineRef.current?.conn.stats.rtt} /> : (
                <div className="bump-chip whitespace-nowrap"><span className="font-semibold">Runly Bump</span><span className="text-white/65 max-[440px]:hidden">Labs</span></div>
              )}
              <div className="pointer-events-auto flex items-center gap-2">
                {inMatch && !matchEnd && !online && <button type="button" className="bump-icon-btn" onClick={paused ? resume : pause} disabled={!ready} aria-label={paused ? "Reanudar" : "Pausar"} data-testid="bump-pause">{paused ? <Play size={18} aria-hidden /> : <Pause size={18} aria-hidden />}</button>}
                <button type="button" className="bump-icon-btn" onClick={toggleSound} aria-label={audible ? "Silenciar" : "Activar sonido"} aria-pressed={!audible} data-testid="bump-sound">{audible ? <Volume2 size={18} aria-hidden /> : <VolumeX size={18} aria-hidden />}</button>
                <button type="button" className="bump-icon-btn" onClick={exit} aria-label={online || net ? "Salir de la sala y volver a los juegos" : "Volver a los juegos"}><LayoutGrid size={18} aria-hidden /></button>
                <button type="button" className="bump-icon-btn" onClick={close} aria-label={online || net ? "Salir de la sala y cerrar Runly Bump" : "Cerrar Runly Bump"} data-testid="bump-close"><X size={18} aria-hidden /></button>
              </div>
            </div>
            {inMatch && !ready && <p className="absolute inset-0 flex items-center justify-center text-sm text-white/80" role="status">Cargando Bumpies…</p>}
            {inMatch && ready && hud && !paused && <Countdown hud={hud} reduced={reduced} />}
            {inMatch && ready && hud && <RoundBanner hud={hud} participants={participants} art={art.current} reduced={reduced} me={me} />}
            {inMatch && online && ready && me >= 0 && hud?.out?.[me] && hud.phase === "playing" && <p className="bump-chip absolute bottom-6 left-1/2 -translate-x-1/2" role="status">Quedaste fuera: mira cómo termina la ronda</p>}
            {showTouch && <TouchControls controls={controlsRef.current} disabled={paused || hud?.phase !== "playing"} />}
            {inMatch && paused && (
              <section data-bump-overlay className="bump-overlay absolute inset-0 z-20 flex items-center justify-center p-3" aria-labelledby="bump-paused-title" data-testid="bump-paused">
                <div className="bump-card dark flex w-full max-w-xs flex-col gap-2">
                  <h2 id="bump-paused-title" className="text-lg font-bold">En pausa</h2>
                  <Button ref={resumeRef} type="button" className="min-h-11" onClick={resume} data-testid="bump-resume"><Play size={16} aria-hidden /> Seguir</Button>
                  <Button type="button" variant="secondary" className="min-h-11" onClick={start}>Reiniciar partida</Button>
                  <Button type="button" variant="secondary" className="min-h-11" onClick={toSetup}>Configurar</Button>
                </div>
              </section>
            )}
            {inMatch && matchEnd && !online && st.mode.result && (
              <div data-bump-overlay className="absolute inset-0 z-20">
                <Results result={st.mode.result} participants={participants} art={art.current} reduced={reduced} onRematch={start} onSetup={toSetup} onExit={onExit} />
              </div>
            )}
            {inMatch && online && serverResult && (
              <div data-bump-overlay className="absolute inset-0 z-20">
                <Results result={serverResult} participants={participants} art={art.current} reduced={reduced} me={me} rematchLabel="Revancha" setupLabel="Salir de la sala"
                  note={net.room.result.saved ? "Resultado decidido y guardado por el servidor." : "Resultado decidido por el servidor (no se pudo guardar el historial)."}
                  onRematch={() => onlineRef.current?.send({ t: "rematch" })} onSetup={() => leaveRoom()} onExit={exit} />
              </div>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
