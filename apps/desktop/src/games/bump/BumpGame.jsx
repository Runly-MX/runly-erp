// Runly Bump: Último en pie (F03), its online rooms (F04) and the social shell (F05: menu, coworkers, invitations,
// statistics, settings). Solo: setup -> match -> results over the pure mode in apps/shared; online, the same loop draws the
// server's match (prediction + interpolation in online/onlineSession.js) and never pauses. Full viewport on the Radix Dialog primitive like Orbit and the lab: a swipe never closes it, Escape/P/Back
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
import { artPaths, fxPaths, imageUrl, loadManifest, releaseManifests } from "./assets.js";
import { createRenderer } from "./render/renderer.js";
import { createVfx } from "./render/vfx.js";
import { createMarkerSprites } from "./render/markers.js";
import { artUrl, audioUrl } from "./brand.js";
import { clearControls, createControls, frameOf, isGameKey, keyDown, keyUp } from "./controls.js";
import { createBumpAudio } from "./audio.js";
import { RESULTS_HOLD_MS, musicTarget } from "./musicDirector.js";
import { cleanSetup, createRun, hudKey, hudOf, tickRun, viewEvent } from "./match.js";
import TouchControls from "./TouchControls.jsx";
import Setup from "./hud/Setup.jsx";
import Menu from "./hud/Menu.jsx";
import MenuBackdrop from "./hud/MenuBackdrop.jsx";
import Stats from "./hud/Stats.jsx";
import Settings from "./hud/Settings.jsx";
import Results from "./hud/Results.jsx";

const ICON = artUrl("I1", "standard", 64), ICON_HI = artUrl("I1", "standard", 128);
const ICON_SET = ICON && ICON_HI ? `${ICON} 1x, ${ICON_HI} 3x` : undefined;
import { Countdown, RoundBanner, Scoreboard, StatusChip } from "./hud/MatchHud.jsx";
import BumpLab from "./BumpLab.jsx";
import { ConnectionChip, OnlineLobby } from "./online/OnlineLobby.jsx";
import Together, { InviteBanner } from "./online/Together.jsx";
import { setBumpPresence } from "./online/presence.js";
import { useBumpOnline } from "./online/useBumpOnline.js";
import { createDiagnostics, labDiagnosticsOn } from "./diagnostics.js";
import DiagPanel from "./hud/DiagPanel.jsx";

const TIER_DPR = { ultra: 1, high: 1, balanced: 0.85, low: 0.7 };
const prefersReduced = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const coarse = () => globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;
const labsOn = () => { if (import.meta.env?.DEV) return true; try { return globalThis.localStorage?.getItem("runly.games.labs") === "1"; } catch { return false; } };
const PORTRAIT_QUALITY = "light";
const IDS = CHARACTERS.map((c) => c.id);

// Canvas space covered by the HUD (top) and, in portrait, by the touch controls (bottom), in device px, so the framing camera
// keeps players out from under them. In landscape the stick and buttons sit at the sides and the island stays centred.
function measureInsets(canvas, ratio) {
  const stage = canvas.getBoundingClientRect(), host = canvas.parentElement;
  const hud = host?.querySelector(".bump-hud"), touch = host?.querySelector(".bump-touch");
  const top = hud ? Math.max(0, hud.getBoundingClientRect().bottom - stage.top) : 0;
  const bottom = touch && stage.height > stage.width ? Math.max(0, stage.bottom - touch.getBoundingClientRect().top) : 0;
  return { top: top * ratio, bottom: bottom * ratio };
}

const MENU_SCREENS =new Set(["menu", "setup", "stats", "settings"]);

export default function BumpGame({ open, onExit, onClose }) {
  const { userProfile, session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const store = useMemo(() => createGameStore("bump", { companyId: activeCompanyId, userId: userProfile?.id }), [activeCompanyId, userProfile?.id]);
  const reducedAuto = useMemo(prefersReduced, []);
  const prefs = useMiraiSoundPrefs();
  const audible = prefs.enabled && prefs.channels.game;
  // A08 cues (one format, fetched with sound on); measure: limiter peak meter for the lab and the verification scripts.
  const audioRef = useRef(null); if (!audioRef.current) audioRef.current = createBumpAudio(miraiSounds, { urlFor: audioUrl, measure: labsOn() });
  useEffect(() => { audioRef.current?.applyVolume(); }, [prefs.volume, prefs.mix?.effects, prefs.mix?.music]);
  // Labs verification handle (stats, limiter, recording) for as long as the game is open, menus included.
  useEffect(() => {
    const a = audioRef.current;
    if (!open || !labsOn()) return undefined;
    globalThis.__bumpAudio = a;
    return () => { if (globalThis.__bumpAudio === a) delete globalThis.__bumpAudio; };
  }, [open]);
  const [setup, setSetup] = useState(() => cleanSetup(store.prefs().setup));
  const set = useCallback((patch) => setSetup((s) => { const next = cleanSetup({ ...s, ...patch }); store.savePrefs({ setup: next }); return next; }), [store]);
  const reduced = setup.reduced ?? reducedAuto;
  const reducedRef = useRef(reduced); reducedRef.current = reduced;

  const online = useBumpOnline({ token, companyId: activeCompanyId });
  const onlineRef = online.session; // the room session while in a room
  const net = online.net; // its { status, reason, room, me, notice }
  // menu | setup | together (entry, or the lobby while in a room) | stats | settings | match | lab
  const [screen, setScreen] = useState(() => (online.highlight ? "together" : "menu"));
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  const [hud, setHud] = useState(null);
  const [backArm, setBackArm] = useState(0);
  const [portraits, setPortraits] = useState({});
  const pausedRef = useRef(paused); pausedRef.current = paused;
  // Effects load when a match runs with sound on (or sound is turned on during one).
  useEffect(() => { if (screen === "match" && audible) audioRef.current.prepare(); }, [screen, audible]);
  // A09 music by game state (musicDirector.js): one decision per change; the same answer twice is a no-op, so
  // reconnections, pauses and rematches inside the results hold never restart a track. A company change frees it all.
  const matchPhase = screen === "match" ? hud?.phase ?? null : null;
  const [settled, setSettled] = useState(false);
  useEffect(() => { setSettled(false); if (matchPhase !== "matchEnd") return undefined; const t = setTimeout(() => setSettled(true), RESULTS_HOLD_MS); return () => clearTimeout(t); }, [matchPhase]);
  const musicPrev = useRef(null), musicCompany = useRef(activeCompanyId);
  const musicOn = audible && prefs.volume > 0 && (prefs.mix?.music ?? 1) > 0;
  useEffect(() => {
    if (musicCompany.current !== activeCompanyId) { musicCompany.current = activeCompanyId; audioRef.current.reset(); musicPrev.current = null; }
    const t = musicTarget({ open, audible: musicOn, screen, phase: matchPhase, online: Boolean(run.current?.online), resultsSettled: settled, prev: musicPrev.current });
    musicPrev.current = t;
    audioRef.current.setMusic(t);
  }, [open, musicOn, screen, matchPhase, settled, activeCompanyId]);
  const readyRef = useRef(false); readyRef.current = ready;
  const screenRef = useRef(screen); screenRef.current = screen;
  useEffect(() => { setBumpPresence(screen); }, [screen]);
  useEffect(() => () => setBumpPresence(null), []);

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
  // Premium layers (F06-AVI): optional, never block "ready"; each stays null (procedural fallback) until its file loads.
  const fxRef = useRef(null); if (!fxRef.current) fxRef.current = { shadow: null, brace: null, impact: null, celebration: null, markers: createMarkerSprites() };
  const vfxRef = useRef(null); if (!vfxRef.current) vfxRef.current = createVfx();
  const run = useRef(null);
  const recorded = useRef(false);
  const [tierNow, setTierNow] = useState("ultra");
  const tierRef = useRef("ultra");
  // Device-lab diagnostics (F06-FRC): no collector, no panel and no listeners outside the lab.
  const diagOn = useMemo(labDiagnosticsOn, []);
  const diagRef = useRef(null);
  const [diag, setDiag] = useState(null);
  useEffect(() => {
    if (!open || !diagOn) return undefined;
    const d = createDiagnostics(); diagRef.current = d; setDiag(d);
    return () => { d.dispose(); if (diagRef.current === d) diagRef.current = null; setDiag(null); };
  }, [open, diagOn]);
  const setupRef = useRef(setup); setupRef.current = setup;
  const diagContext = useCallback(() => {
    const r = screenRef.current === "match" ? run.current : null, c = canvasRef.current;
    return {
      run: r?.online ? r : null,
      graphics: {
        canvas: c ? [c.width, c.height] : null, dpr: globalThis.devicePixelRatio ?? 1, qualitySelected: setupRef.current.quality,
        qualityEffective: art.current.quality, tier: statsRef.current.tier(), participants: r?.st?.players?.length ?? 0,
        effects: statsRef.current.tier() !== "low", reducedMotion: reducedRef.current,
      },
      simulation: r ? { phase: r.st.mode.phase, round: r.st.mode.round, tick: r.st.mode.tick, sudden: Boolean(r.st.sudden?.active), ratio: r.realMs ? +((r.st.mode.tick * 1000) / 60 / r.realMs).toFixed(3) : null } : null,
    };
  }, []);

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
    const fx = fxRef.current, fxp = fxPaths(quality);
    // Another tier: drop the old images first (retain() below empties their src, and a broken image must never be drawn).
    const hadCelebration = !!fx.celebration;
    if (fx.quality !== quality) { fx.shadow = fx.brace = fx.impact = fx.celebration = null; fx.quality = quality; }
    // Reduced motion never draws the brace shimmer, the impact or the celebration, so those strips are not fetched.
    for (const k of reduced ? ["shadow"] : ["shadow", "brace", "impact"]) cache.load(fxp[k]).then((img) => { if (alive && img) fx[k] = img; });
    if (hadCelebration && !reduced) cache.load(fxp.celebration).then((img) => { if (alive && img) fx.celebration = img; });
    fx.markers.load(artUrl("A5"));
    Promise.all([Promise.all(paths.images.map((p) => cache.load(p))), Promise.all(paths.manifests.map(loadManifest))]).then(([imgs, mans]) => {
      if (!alive) return;
      cache.retain(new Set([...paths.images, ...portraitPaths.images.slice(2), ...Object.values(fxp)]));
      const uniq = [...new Set(chars)];
      art.current = { arena: { img: imgs[0], man: mans[0] }, sky: imgs[1], chars: Object.fromEntries(uniq.map((id, i) => [id, { img: imgs[2 + i], man: mans[1 + i] }])), quality };
      setReady(true);
    });
    return () => { alive = false; };
  }, [screen, quality, ids, portraitPaths, reduced]);

  const start = useCallback(() => {
    run.current = createRun(setup);
    vfxRef.current.reset();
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
  const resume = useCallback(() => { run.current?.fixed.reset(); audioRef.current.resume(); setPaused(false); stageRef.current?.focus(); }, []);
  const toSetup = useCallback(() => { run.current = null; setPaused(false); setHud(null); setScreen("setup"); }, []);
  const toMenu = useCallback(() => { run.current = null; setPaused(false); setHud(null); setScreen("menu"); }, []);

  // Online room: one session per room (useBumpOnline); its room messages move the screen between lobby and match.
  const { leaveRoom: leaveSession, enterRoom: joinSession, dropClosed, highlight } = online;
  const leaveRoom = useCallback((toScreen = "together") => {
    leaveSession();
    if (run.current?.online) run.current = null;
    setHud(null); setScreen(toScreen);
  }, [leaveSession]);
  const enterRoom = useCallback((code) => { joinSession(code); setScreen("together"); }, [joinSession]);
  // Rooms belong to one company: switching company leaves the room instead of playing on under the other one.
  const companyRef = useRef(activeCompanyId);
  useEffect(() => {
    if (companyRef.current === activeCompanyId) return;
    companyRef.current = activeCompanyId;
    if (onlineRef.current) { leaveRoom("together"); online.setError("Cambiaste de empresa: saliste de la sala."); }
  }, [activeCompanyId, leaveRoom, onlineRef, online]);
  // A notification link clicked while the game is open: show that invitation (outside a room and a match).
  useEffect(() => { if (highlight && MENU_SCREENS.has(screenRef.current)) setScreen("together"); }, [highlight]);
  const phase = net?.room?.phase;
  useEffect(() => {
    const s = onlineRef.current;
    if (!s) return;
    if (phase === "playing" || phase === "ended") {
      if (run.current !== s) { run.current = s; setReady(false); setHud(null); clearControls(controlsRef.current); }
      setScreen("match");
    } else if (phase === "lobby") { if (run.current === s) run.current = null; setHud(null); setScreen("together"); }
  }, [phase, onlineRef]);
  useEffect(() => { if (net?.status === "closed") { run.current = run.current?.online ? null : run.current; setScreen("together"); dropClosed(net.reason); } }, [net?.status, net?.reason, dropClosed]);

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
    let raf = 0, last = performance.now(), key = "", cd = 0, frames = 0, fpsAt = last, insets = {}, insetAt = 0;
    const measureAudio = labsOn();
    const fit = () => {
      const q = art.current.quality ?? "standard";
      const dpr = Math.min(globalThis.devicePixelRatio || 1, QUALITIES[q].dprCap) * TIER_DPR[statsRef.current.tier()];
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    };
    // Effects get the confirmed events; the celebration strip is fetched at the first round end (contract A6).
    const feedFx = (e, now) => {
      vfxRef.current.onEvent(e, now);
      const fx = fxRef.current;
      if (e.type === "roundEnd" && !fx.celebration && !fx.celebrationLoading && !reducedRef.current) {
        fx.celebrationLoading = true;
        const path = fxPaths(art.current.quality ?? "standard").celebration;
        cacheRef.current.load(path).then((img) => { fx.celebration = img; fx.celebrationLoading = false; });
      }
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
      const dg = diagRef.current;
      dg?.frame(elapsed * 1000);
      if (live) {
        let steps = 0;
        const simAt = dg ? performance.now() : 0;
        r.fixed.advance(elapsed, () => {
          steps++;
          if (r.online) { r.tick(frameOf(controlsRef.current)); return; }
          for (const e of tickRun(r, frameOf(controlsRef.current), now)) { e.k = r.st.mode.tick; feedFx(e, now); audioRef.current.event(e); if (e.type === "matchEnd") onMatchEnd(e); }
        });
        if (dg && steps) dg.sim((performance.now() - simAt) / steps, steps);
        r.realMs += Math.min(elapsed, 0.25) * 1000;
        r.worldMs += elapsed * 1000;
      }
      if (r.online) {
        for (const e of r.drain()) { feedFx(e, now); audioRef.current.event(e, r.slot ?? -1); viewEvent(r, e, now); }
        if (!r.compose(now)) return;
      }
      if (measureAudio) { const pk = audioRef.current.peak(); if (pk > (globalThis.__bumpPeak ?? 0)) globalThis.__bumpPeak = pk; }
      fit();
      if (canvas.width > 1) {
        const ratio = canvas.width / Math.max(1, canvas.clientWidth);
        if (now - insetAt > 250) { insetAt = now; insets = measureInsets(canvas, ratio); }
        const drawAt = dg ? performance.now() : 0;
        rendererRef.current.render(ctx, {
          st: r.st, prev: r.prev, alpha: live && !r.online ? Math.min(1, r.fixed.alpha()) : 1, art: art.current, view: r.view,
          opts: { reduced: reducedRef.current, effects: statsRef.current.tier() !== "low", inspector: {}, nowMs: now, worldMs: r.worldMs, frame: { insets }, me: r.online ? (r.slot ?? -1) : 0 },
          fx: fxRef.current, vfx: vfxRef.current,
          width: canvas.width, height: canvas.height, ratio,
        });
        if (dg) dg.render(performance.now() - drawAt);
      }
      const h = hudOf(r.st);
      const k = hudKey(h);
      if (k !== key) { if (live && h.phase === "countdown" && h.countdown !== cd) audioRef.current.play("tick"); cd = h.countdown; key = k; setHud(h); }
      frames++;
      const ds = canvas.dataset;
      const setD = (n, v) => { if (ds[n] !== v) ds[n] = v; };
      setD("phase", r.st.mode.phase); setD("sudden", r.st.sudden?.active ? "1" : "0"); setD("round", String(r.st.mode.round)); setD("standing", String(h.standing)); setD("players", String(h.total));
      setD("tick", String(r.st.mode.tick)); setD("paused", pausedRef.current ? "1" : "0"); setD("ready", readyRef.current ? "1" : "0");
      const p0 = r.st.players[r.online ? Math.max(0, r.slot ?? 0) : 0];
      setD("p0", `${p0.x.toFixed(3)},${p0.y.toFixed(3)},${p0.state}`);
      setD("quality", art.current.quality ?? ""); setD("ratio", (r.realMs ? (r.st.mode.tick * 1000) / 60 / r.realMs : 1).toFixed(3));
      if (now - fpsAt >= 1000) { setD("fps", String(Math.round((frames * 1000) / (now - fpsAt)))); setD("p95", String(statsRef.current.summary().p95)); frames = 0; fpsAt = now; }
    };
    raf = requestAnimationFrame(loop);
    // Hidden tab: the audio context suspends (music resumes where it was); a paused solo match stays silent on return.
    const onHidden = () => { audioRef.current.setHidden(document.hidden, pausedRef.current); if (run.current?.online) run.current.setHidden(document.hidden); else if (document.hidden) pause(); };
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
    const fx = fxRef.current;
    if (fx) { fx.markers.release(); fx.shadow = fx.brace = fx.impact = fx.celebration = null; fx.quality = null; }
    vfxRef.current?.reset();
    releaseManifests();
    run.current = null;
    const c = canvasRef.current;
    if (c) { c.width = 0; c.height = 0; }
  }, []);

  const onKeyDown = (e) => {
    if (screen !== "match" || e.target.closest?.("[data-bump-overlay]")) return;
    if ((e.key === "p" || e.key === "P") && !e.repeat && !isOnline) { e.preventDefault(); if (paused) resume(); else pause(); return; }
    if (!isGameKey(e.code)) return;
    e.preventDefault();
    if (!e.repeat && !paused) keyDown(controlsRef.current, e.code);
  };
  const onKeyUp = (e) => { if (isGameKey(e.code)) keyUp(controlsRef.current, e.code); };

  const toggleSound = () => {
    if (audible) { miraiSounds.setEnabled(false); audioRef.current.stopAll(); return; }
    miraiSounds.setEnabled(true); miraiSounds.setChannel("game", true);
  };

  if (screen === "lab") return <BumpLab open onExit={() => setScreen("settings")} onClose={onClose} />;

  const isOnline = !!run.current?.online;
  const me = isOnline ? (run.current.slot ?? -1) : 0;
  const st = run.current?.st;
  const participants = (isOnline ? net?.room?.participants?.map((p, slot) => (slot === me ? { ...p, name: `${p.name} (tú)` } : p)) : st?.mode.participants) ?? [];
  const serverResult = isOnline && net?.room?.phase === "ended" && net.room.result ? { winner: net.room.result.winnerSlot, standings: net.room.result.standings } : null;
  const matchEnd = isOnline ? !!serverResult : st?.mode.phase === "matchEnd";
  const inMatch = screen === "match" && st;
  const showTouch = inMatch && ready && coarse() && !matchEnd && (!isOnline || (me >= 0 && !hud?.out?.[me]));
  const amHost = !!net?.room && net.room.host === net.me?.userId;
  const myMember = net?.room?.members.find((m) => m.userId === net.me?.userId);
  const backdrop = MENU_SCREENS.has(screen) || screen === "together";
  const close = () => { if (onlineRef.current) leaveRoom(); onClose(); };
  const exit = () => { if (onlineRef.current) leaveRoom(); onExit(); };

  return (
    <Dialog open={open} rearm={backArm} onOpenChange={(v) => { if (v) return; if (inMatch && !matchEnd && (isOnline || !paused)) { pause(); setBackArm((n) => n + 1); } else close(); }}>
      <DialogPortal>
        <DialogPrimitive.Content
          aria-describedby="bump-desc"
          onEscapeKeyDown={(e) => { if (!inMatch || matchEnd) return; e.preventDefault(); if (isOnline) return; if (paused) resume(); else pause(); }}
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          className="bump-root fixed inset-0 z-50 flex outline-none"
          data-screen={screen}
          data-backdrop={backdrop ? "" : undefined}
        >
          <DialogPrimitive.Title className="sr-only">Runly Bump, último en pie</DialogPrimitive.Title>
          <p id="bump-desc" className="sr-only">Empuja a los demás Bumpies fuera de la isla. Muévete con WASD o las flechas, Espacio embiste (Bump), E o Mayús se protege (Brace). P o Escape pausan.</p>
          <div ref={stageRef} tabIndex={-1} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onContextMenu={(e) => e.preventDefault()} className="bump-stage relative min-h-0 min-w-0 flex-1 outline-none">
            {backdrop && <MenuBackdrop quality={quality} reduced={reduced} dim={screen === "menu" ? "menu" : "panel"} />}
            <canvas ref={bindCanvas} onPointerDown={() => stageRef.current?.focus()} className="absolute inset-0 h-full w-full" role="img" aria-label="Arena Crystal Islands" data-testid="bump-canvas" />
            {screen === "menu" && <Menu portraits={portraits} reduced={reduced} quality={quality} access={online.access} invitations={online.invitations} onSolo={() => setScreen("setup")} onTogether={() => { online.setError(null); online.refreshInvitations(); setScreen("together"); }} onStats={() => setScreen("stats")} onSettings={() => setScreen("settings")} onExit={exit} />}
            {screen === "setup" && <Setup setup={setup} set={set} portraits={portraits} onPlay={start} onBack={() => setScreen("menu")} />}
            {screen === "stats" && <Stats token={token} device={store.read().stats ?? {}} onBack={() => setScreen("menu")} />}
            {screen === "settings" && <Settings setup={setup} set={set} reducedAuto={reducedAuto} audible={audible} onToggleSound={toggleSound} token={token} access={online.access} showLab={labsOn()} onLab={() => setScreen("lab")} onBack={() => setScreen("menu")} />}
            {screen === "together" && !net?.room && <Together access={online.access} busy={online.busy || !!net} error={online.error} invitations={online.invitations} highlight={online.highlight} token={token} userId={userProfile?.id} onCreate={online.createRoom} onJoin={enterRoom} onDecline={online.decline} onBack={() => setScreen("menu")} />}
            {screen === "together" && net?.room && <OnlineLobby room={net.room} me={net.me} portraits={portraits} reduced={reduced} notice={net.notice} send={(m) => onlineRef.current?.send(m)} onLeave={() => leaveRoom()} onInvite={online.invite} />}
            {online.incoming && screen !== "together" && !(inMatch && !matchEnd) && (
              <InviteBanner incoming={net?.room ? { ...online.incoming, title: `${online.incoming.title}. Sal de esta sala para unirte.` } : online.incoming}
                onOpen={net?.room ? online.dismissIncoming : () => { online.dismissIncoming(); setScreen("together"); }} onDismiss={online.dismissIncoming} />
            )}
            <div className="bump-hud pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2">
              {inMatch && hud ? (
                <div className="flex min-w-0 flex-col items-start gap-1.5">
                  <div className="flex flex-wrap items-center gap-1.5"><StatusChip hud={hud} />{isOnline && <ConnectionChip status={net?.status} rtt={onlineRef.current?.conn.stats.rtt} />}</div>
                  <Scoreboard hud={hud} participants={participants} />
                </div>
              ) : net ? <ConnectionChip status={net.status} rtt={onlineRef.current?.conn.stats.rtt} /> : (
                <div className="bump-chip whitespace-nowrap pl-2" data-testid="bump-brand-chip">{ICON && <img src={ICON} srcSet={ICON_SET} alt="" aria-hidden className="bump-chip-icon" decoding="async" />}<span className="font-semibold">Runly Bump</span><span className="text-white/65 max-[440px]:hidden">Labs</span></div>
              )}
              <div className="pointer-events-auto flex items-center gap-2">
                {diag && <DiagPanel diag={diag} getContext={diagContext} audio={audioRef.current} prefs={prefs} />}
                {inMatch && !matchEnd && !isOnline && <button type="button" className="bump-icon-btn" onClick={paused ? resume : pause} disabled={!ready} aria-label={paused ? "Reanudar" : "Pausar"} data-testid="bump-pause">{paused ? <Play size={18} aria-hidden /> : <Pause size={18} aria-hidden />}</button>}
                <button type="button" className="bump-icon-btn" onClick={toggleSound} aria-label={audible ? "Silenciar" : "Activar sonido"} aria-pressed={!audible} data-testid="bump-sound">{audible ? <Volume2 size={18} aria-hidden /> : <VolumeX size={18} aria-hidden />}</button>
                <button type="button" className="bump-icon-btn" onClick={exit} aria-label={isOnline || net ? "Salir de la sala y volver a los juegos" : "Volver a los juegos"}><LayoutGrid size={18} aria-hidden /></button>
                <button type="button" className="bump-icon-btn" onClick={close} aria-label={isOnline || net ? "Salir de la sala y cerrar Runly Bump" : "Cerrar Runly Bump"} data-testid="bump-close"><X size={18} aria-hidden /></button>
              </div>
            </div>
            {inMatch && isOnline && net?.status && net.status !== "open" && (
              <div className="bump-dim pointer-events-none absolute inset-0 flex items-center justify-center" data-testid="bump-reconnecting">
                <p className="bump-chip">{net.status === "reconnecting" ? "Reconectando, la partida sigue…" : "Sin conexión con la sala"}</p>
              </div>
            )}
            {inMatch && !ready && <p className="absolute inset-0 flex items-center justify-center text-sm text-white/80" role="status">Cargando Bumpies…</p>}
            {inMatch && ready && hud && !paused && <Countdown hud={hud} reduced={reduced} />}
            {inMatch && ready && hud && <RoundBanner hud={hud} participants={participants} art={art.current} reduced={reduced} me={me} />}
            {inMatch && isOnline && ready && me >= 0 && hud?.out?.[me] && hud.phase === "playing" && <p className="bump-chip absolute bottom-6 left-1/2 -translate-x-1/2" role="status">Quedaste fuera: mira cómo termina la ronda</p>}
            {showTouch && <TouchControls controls={controlsRef.current} disabled={paused || hud?.phase !== "playing"} />}
            {inMatch && paused && (
              <section data-bump-overlay className="bump-overlay absolute inset-0 z-20 flex items-center justify-center p-3" aria-labelledby="bump-paused-title" data-testid="bump-paused">
                <div className="bump-card dark flex w-full max-w-xs flex-col gap-2">
                  <h2 id="bump-paused-title" className="text-lg font-bold">En pausa</h2>
                  <Button ref={resumeRef} type="button" className="min-h-11" onClick={resume} data-testid="bump-resume"><Play size={16} aria-hidden /> Seguir</Button>
                  <Button type="button" variant="secondary" className="min-h-11" onClick={start}>Reiniciar partida</Button>
                  <Button type="button" variant="secondary" className="min-h-11" onClick={toSetup}>Configurar</Button>
                  <Button type="button" variant="ghost" className="min-h-11" onClick={toMenu}>Menú principal</Button>
                </div>
              </section>
            )}
            {inMatch && matchEnd && !isOnline && st.mode.result && (
              <div data-bump-overlay className="absolute inset-0 z-20">
                <Results result={st.mode.result} participants={participants} art={art.current} reduced={reduced} onRematch={start} onSetup={toSetup} onExit={toMenu} exitLabel="Menú" />
              </div>
            )}
            {inMatch && isOnline && serverResult && (
              <div data-bump-overlay className="absolute inset-0 z-20">
                <Results result={serverResult} participants={participants} art={art.current} reduced={reduced} me={me} setupLabel="Salir de la sala"
                  rematchLabel={amHost ? "Revancha" : myMember?.ready ? "Listo: esperando al anfitrión" : "Listo para la revancha"}
                  note={`${net.room.result.saved ? "Resultado decidido y guardado por el servidor." : "Resultado decidido por el servidor (no se pudo guardar el historial)."}${amHost ? "" : " La revancha empieza cuando el anfitrión la abre."}`}
                  onRematch={() => onlineRef.current?.send(amHost ? { t: "rematch" } : { t: "ready", on: !myMember?.ready })} onSetup={() => leaveRoom()} onExit={exit} />
              </div>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  );
}
