// Orbit's Canvas 2D renderer and its presentation state (camera, trail, particles, effects, moods). Never changes the rules:
// it reads the engine state and the events the view hands it. Cosmic Liquid: a mirrored vertical gradient, the liquid
// ribbons of the region crossing at their own parallax, two star layers, illustrated planets with atmospheres, and MirAI.
import { H, REGIONS, TAU, W, WELL_R, aim, cometX, launchDirection, orbitRadius, params } from "./engine.js";
import { drawFlight, drawPose, drawRig } from "./character.js";

const GLOW = { garden: "#7be38f", ocean: "#4fc3ff", ice: "#a9e8ff", moon: "#c9c3ff", crystal: "#c08cff", gas: "#b48cff", ringed: "#e2a7ff", volcanic: "#ff8a4c", station: "#7fe9ff" };
const FLIGHT_HEADING = -0.5; // the flight pose already points up-right
const CHAR_SIZE = 70;
const ANCHOR = 0.64; // the current planet sits at 64 percent of the screen height (56 behind the menu)
const QUALITY = { high: { dprMax: 2, ribbons: 3, particles: 1, trail: 26 }, medium: { dprMax: 1.5, ribbons: 2, particles: 0.5, trail: 18 }, low: { dprMax: 1, ribbons: 0, particles: 0, trail: 10 } };

export const qualityOf = (tier) => QUALITY[tier] ?? QUALITY.high;

export function createView({ reduced = false, tier = "high" } = {}) {
  return {
    reduced, tier, anchor: ANCHOR, t: 0, camY: 0, camReady: false, shake: 0, trail: [], particles: [], fx: [], popups: [], past: [],
    region: 0, regionFrom: null, regionT: 1, squash: 0, rot: 0, look: { suit: "default", accessory: "none", mood: null, moodUntil: 0, steady: "neutral" },
    defeat: null, flash: 0, vignette: null,
  };
}

const rnd = (() => { let x = 7; return () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; }; })();
function burst(v, x, y, n, color, speed = 120) {
  const count = Math.round(n * qualityOf(v.tier).particles);
  if (v.reduced) return;
  for (let i = 0; i < count; i++) {
    const a = rnd() * TAU, sp = speed * (0.4 + rnd());
    v.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, age: 0, life: 0.5 + rnd() * 0.5, size: 1.5 + rnd() * 2.5, color });
  }
}
const addFx = (v, img, x, y, { dur = 0.45, scale = [0.5, 1.5], alpha = [1, 0], size = 110 } = {}) => { if (!v.reduced || img === "impact-ring") v.fx.push({ img, x, y, age: 0, dur, scale, alpha, size }); };

// Turns engine events into presentation (and returns nothing: sounds are the shell's job).
export function viewEvents(v, s, events) {
  for (const e of events) {
    if (e.type === "capture" || e.type === "perfect") {
      v.squash = 1;
      v.past = [...v.past.slice(-1), { ...s.planet, fade: 1 }].filter((p) => p.id !== s.planet.id);
      addFx(v, "effects/gravity-ripple.svg", s.planet.x, s.planet.y, { size: orbitRadius(s.planet) * 2.6, dur: 0.6 });
      if (e.type === "perfect") addFx(v, "effects/capture-perfect.svg", e.x, e.y, { size: 120, dur: 0.55 });
      else addFx(v, "effects/capture.svg", e.x, e.y, { size: 96 });
      burst(v, e.x, e.y, e.type === "perfect" ? 26 : 14, e.type === "perfect" ? "#ffe08a" : "#9ff7ff");
      v.popups.push({ x: e.x, y: e.y - 30, age: 0, text: `+${e.gain}`, big: e.type === "perfect" });
      v.look.mood = e.type === "perfect" ? "celebrate" : "happy"; v.look.moodUntil = v.t + 0.9;
    }
    if (e.type === "star" || e.type === "crystal") { burst(v, e.x, e.y, e.type === "star" ? 10 : 14, e.type === "star" ? "#ffd86b" : "#b48cff", 90); addFx(v, "effects/spark.svg", e.x, e.y, { size: 54, dur: 0.35 }); }
    if (e.type === "shield" || e.type === "magnet" || e.type === "warp") { addFx(v, "effects/shield-pulse.svg", e.x, e.y, { size: 90 }); burst(v, e.x, e.y, 12, "#8ff8eb", 80); v.look.mood = "surprised"; v.look.moodUntil = v.t + 0.6; }
    if (e.type === "shieldHit") { addFx(v, "effects/shield-pulse.svg", e.x, e.y, { size: 130, dur: 0.6 }); burst(v, e.x, e.y, 18, "#bdf6ff", 160); v.shake = 0.25; }
    if (e.type === "impact") { addFx(v, "effects/impact-ring.svg", e.x, e.y, { size: 130, dur: 0.5 }); burst(v, e.x, e.y, 22, "#ffb3c7", 170); v.shake = 0.45; v.flash = 0.6; }
    if (e.type === "retry") { v.look.mood = "surprised"; v.look.moodUntil = v.t + 0.8; v.trail = []; }
    if (e.type === "region") { v.regionFrom = v.region; v.region = s.region; v.regionT = 0; }
    if (e.type === "defeat") v.defeat = { cause: e.cause, age: 0, x: s.x, y: s.y, rot: v.rot };
  }
}

export function stepView(v, s, dt) {
  v.t += dt;
  const target = s.mode === "flight" ? s.planet.y + (s.target.y - s.planet.y) * Math.min(1, s.flightTime / Math.max(0.3, s.flightLimit * 0.6)) : s.planet.y;
  if (!v.camReady) { v.camY = target; v.camReady = true; }
  v.camY += (target - v.camY) * Math.min(1, dt * (v.reduced ? 8 : 3.2));
  v.shake = Math.max(0, v.shake - dt);
  v.flash = Math.max(0, v.flash - dt * 2);
  v.squash = Math.max(0, v.squash - dt * 4);
  v.regionT = Math.min(1, v.regionT + dt / 1.4);
  if (v.defeat) v.defeat.age += dt;
  // The character leans its feet toward the planet while orbiting and along the velocity while flying.
  const want = s.mode === "flight" ? Math.atan2(s.vy, s.vx) : Math.atan2(s.y - s.planet.y, s.x - s.planet.x) + Math.PI / 2;
  const d = Math.atan2(Math.sin(want - v.rot), Math.cos(want - v.rot));
  v.rot += d * Math.min(1, dt * (s.mode === "flight" ? 14 : 10));
  if (!v.defeat) { v.trail.push({ x: s.x, y: s.y, fly: s.mode === "flight" }); const max = qualityOf(v.tier).trail; if (v.trail.length > max) v.trail.splice(0, v.trail.length - max); }
  v.look.steady = s.mode === "orbit" && aim(s).ready ? "focused" : s.energy < 25 ? "sad" : "neutral";
  for (const p of v.particles) { p.age += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.96; p.vy *= 0.96; }
  v.particles = v.particles.filter((p) => p.age < p.life);
  for (const f of v.fx) f.age += dt;
  v.fx = v.fx.filter((f) => f.age < f.dur);
  for (const q of v.popups) q.age += dt;
  v.popups = v.popups.filter((q) => q.age < 1.1);
  for (const p of v.past) p.fade -= dt * 0.8;
  v.past = v.past.filter((p) => p.fade > 0);
}

// A ribbon with soft top and bottom edges (the panorama strips have hard edges), built once per region.
// Shared by every run of the session (keyed by the image, released with it).
const ribbonCache = new WeakMap();
function softRibbon(v, img) {
  if (!img) return null;
  if (ribbonCache.has(img)) return ribbonCache.get(img);
  const c = document.createElement("canvas");
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext("2d");
  x.drawImage(img, 0, 0);
  x.globalCompositeOperation = "destination-in";
  const g = x.createLinearGradient(0, 0, 0, c.height);
  g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(0.3, "rgba(0,0,0,1)"); g.addColorStop(0.7, "rgba(0,0,0,1)"); g.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
  ribbonCache.set(img, c);
  return c;
}

function drawBackdrop(ctx, v, art, region, alpha, cw, ch) {
  const name = REGIONS[region];
  ctx.globalAlpha = alpha;
  // Base gradient: mirrored vertical tiling, so it scrolls forever without a seam.
  const base = art.get(`environments/${name}.webp`);
  if (base) {
    const sc = Math.max(cw / base.naturalWidth, ch / base.naturalHeight * 0.75);
    const th = base.naturalHeight * sc, tw = base.naturalWidth * sc;
    const off = ((-v.camY * 0.05 * (ch / H)) % (th * 2) + th * 2) % (th * 2);
    for (let y = off - th * 2; y < ch; y += th) {
      const flip = Math.round((y - off) / th) % 2 !== 0;
      ctx.save(); ctx.translate((cw - tw) / 2, y + (flip ? th : 0)); if (flip) ctx.scale(1, -1);
      ctx.drawImage(base, 0, 0, tw, th); ctx.restore();
    }
  } else { ctx.fillStyle = "#0c1640"; ctx.fillRect(0, 0, cw, ch); }
  // Liquid ribbons: bands of the region panorama drifting sideways, crossing at parallax 0.35.
  const q = qualityOf(v.tier);
  const ribbon = q.ribbons ? softRibbon(v, art.get(`environments/${name}-ribbon.webp`)) : null;
  if (ribbon) {
    const bh = Math.min(Math.max(ch * 0.34, 150), 420);
    const sc = bh / ribbon.height, srcW = cw / sc;
    const spacing = ch / Math.min(q.ribbons, 2) * 1.05;
    const scroll = -v.camY * 0.35 * (ch / H);
    const first = Math.floor((-scroll - bh) / spacing);
    ctx.globalCompositeOperation = "screen";
    for (let i = first; i * spacing + scroll < ch + bh; i++) {
      const y = i * spacing + scroll;
      const drift = v.reduced ? 0 : v.t * 9 * (i % 2 ? 1 : -1);
      const sx = ((i * 611 + drift) % (ribbon.width - srcW) + (ribbon.width - srcW)) % Math.max(1, ribbon.width - srcW);
      ctx.save(); ctx.globalAlpha = alpha * (i % 2 ? 0.55 : 0.75);
      if (i % 2) { ctx.translate(cw, 0); ctx.scale(-1, 1); }
      ctx.drawImage(ribbon, sx, 0, Math.min(srcW, ribbon.width), ribbon.height, 0, y - bh / 2, cw, bh);
      ctx.restore();
    }
    ctx.globalCompositeOperation = "source-over";
  }
  // Two star layers, tiled.
  for (const [j, para, a] of [[0, 0.18, 0.7], [1, 0.42, 0.9]]) {
    const img = art.get(`environments/${name}-stars-${j}.webp`);
    if (!img) continue;
    const tile = Math.max(cw, ch) * (j ? 0.7 : 1);
    const off = ((v.camY * -para * (ch / H)) % tile + tile) % tile;
    ctx.globalAlpha = alpha * a * (v.reduced ? 1 : 0.85 + 0.15 * Math.sin(v.t * (j ? 1.7 : 1.1)));
    for (let y = off - tile; y < ch; y += tile) for (let x = 0; x < cw; x += tile) ctx.drawImage(img, x, y, tile, tile);
  }
  ctx.globalAlpha = 1;
}

// Soft glows are pre-rendered once per color and scaled: a new radial gradient per planet per frame is the costliest
// thing a software rasterizer does here.
const glowSprites = new Map();
function glowSprite(color) {
  if (!glowSprites.has(color)) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const x = c.getContext("2d");
    const g = x.createRadialGradient(64, 64, 13, 64, 64, 64);
    g.addColorStop(0, color + "88"); g.addColorStop(0.55, color + "26"); g.addColorStop(1, color + "00");
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    glowSprites.set(color, c);
  }
  return glowSprites.get(color);
}
function glow(ctx, x, y, r, color, a) {
  ctx.globalAlpha = a; ctx.drawImage(glowSprite(color), x - r, y - r, r * 2, r * 2); ctx.globalAlpha = 1;
}

function drawPlanet(ctx, v, art, p, { alpha = 1, ring = null }) {
  const breathe = v.reduced ? 1 : 1 + Math.sin(v.t * 1.3 + p.id) * 0.012;
  glow(ctx, p.x, p.y, p.r * 2.1, GLOW[p.kind] ?? "#9fc7ff", 0.85 * alpha);
  if (ring) {
    ctx.save(); ctx.globalAlpha = ring.alpha * alpha; ctx.strokeStyle = ring.color; ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 7]); ctx.lineDashOffset = v.reduced ? 0 : -v.t * 14;
    ctx.beginPath(); ctx.arc(p.x, p.y, orbitRadius(p), 0, TAU); ctx.stroke(); ctx.restore();
  }
  const img = art.get(`planets/${p.kind}.webp`);
  const z = p.r * 2.44 * breathe;
  ctx.globalAlpha = alpha;
  if (img) ctx.drawImage(img, p.x - z / 2, p.y - z / 2, z, z);
  ctx.globalAlpha = 1;
}

function drawExitWindow(ctx, v, s) {
  const a = aim(s), p = params(s), pl = s.planet, R = orbitRadius(pl);
  ctx.save();
  ctx.lineCap = "round";
  // The exit window: a soft wide glow under a bright core, brighter while MirAI is inside it.
  const arc = (r, from, to) => { ctx.beginPath(); ctx.arc(pl.x, pl.y, r, from, to); ctx.stroke(); };
  ctx.strokeStyle = a.ready ? "rgba(143,248,235,0.28)" : "rgba(143,248,235,0.14)"; ctx.lineWidth = 14;
  arc(R, a.angle - p.window, a.angle + p.window);
  ctx.strokeStyle = a.ready ? "rgba(190,255,248,1)" : "rgba(143,248,235,0.6)"; ctx.lineWidth = a.ready ? 5 : 4;
  arc(R, a.angle - p.window, a.angle + p.window);
  ctx.strokeStyle = "rgba(255,220,117,0.35)"; ctx.lineWidth = 12;
  arc(R + 7, a.angle - p.perfect, a.angle + p.perfect);
  ctx.strokeStyle = "rgba(255,236,170,1)"; ctx.lineWidth = 4;
  arc(R + 7, a.angle - p.perfect, a.angle + p.perfect);
  if (a.ready) {
    const l = launchDirection(s);
    const g = ctx.createLinearGradient(s.x, s.y, s.x + Math.cos(l.dir) * 120, s.y + Math.sin(l.dir) * 120);
    g.addColorStop(0, "rgba(196,255,249,0.85)"); g.addColorStop(1, "rgba(196,255,249,0)");
    ctx.strokeStyle = g; ctx.lineWidth = 2.5; ctx.setLineDash([5, 9]);
    ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x + Math.cos(l.dir) * 120, s.y + Math.sin(l.dir) * 120); ctx.stroke();
  }
  ctx.restore();
}

function drawTrail(ctx, v) {
  const t = v.trail;
  if (t.length < 2 || v.reduced) return;
  ctx.save(); ctx.lineCap = "round";
  for (let i = 1; i < t.length; i++) {
    const k = i / t.length;
    ctx.strokeStyle = t[i].fly ? `rgba(${Math.round(120 + 60 * k)},${Math.round(200 + 50 * k)},255,${0.75 * k})` : `rgba(143,248,235,${0.35 * k})`;
    ctx.lineWidth = (t[i].fly ? 9 : 4) * k;
    ctx.beginPath(); ctx.moveTo(t[i - 1].x, t[i - 1].y); ctx.lineTo(t[i].x, t[i].y); ctx.stroke();
  }
  ctx.restore();
}

function drawHazards(ctx, v, art, s) {
  const solar = REGIONS[s.region] === "solar";
  for (const h of s.hop.hazards) {
    if (h.broken) continue;
    if (h.kind === "comet") {
      const x = cometX(h, s.time);
      if (x < -50 || x > W + 50) continue;
      const img = art.get(solar ? "hazards/solar-flare.webp" : "hazards/comet.webp");
      ctx.save(); ctx.translate(x, h.y); ctx.rotate(solar ? 0.5 : -0.6);
      if (img) ctx.drawImage(img, -36, -36, 72, 72);
      ctx.restore();
      continue;
    }
    if (h.kind === "blackHole") {
      ctx.save(); ctx.globalAlpha = 0.18; ctx.strokeStyle = "#c9a6ff"; ctx.setLineDash([2, 10]); ctx.lineDashOffset = v.t * 20;
      ctx.beginPath(); ctx.arc(h.x, h.y, WELL_R, 0, TAU); ctx.stroke(); ctx.restore();
      const img = art.get("hazards/black-hole.webp");
      ctx.save(); ctx.translate(h.x, h.y); ctx.rotate(v.reduced ? 0 : -v.t * 0.9); const z = 92 * (v.reduced ? 1 : 1 + Math.sin(v.t * 3) * 0.04);
      if (img) ctx.drawImage(img, -z / 2, -z / 2, z, z);
      ctx.restore();
      continue;
    }
    const img = art.get("hazards/asteroid.webp");
    ctx.save(); ctx.translate(h.x, h.y + (v.reduced ? 0 : Math.sin(v.t * 1.6 + h.x) * 2)); ctx.rotate(v.reduced ? 0 : v.t * 0.5);
    if (img) ctx.drawImage(img, -h.r * 1.45, -h.r * 1.45, h.r * 2.9, h.r * 2.9);
    ctx.restore();
  }
}

const ITEM_ART = { star: "collectibles/star.webp", crystal: "collectibles/crystal.webp", shield: "collectibles/shield-glass.webp", magnet: "collectibles/magnet.webp", warp: "collectibles/time-warp.webp" };
function drawItems(ctx, v, art, s) {
  for (const it of s.hop.items) {
    if (it.taken) continue;
    const bob = v.reduced ? 0 : Math.sin(v.t * 2.4 + it.x * 0.05) * 3;
    const z = it.type === "star" ? 34 : it.type === "crystal" ? 26 : 40;
    if (it.power) {
      glow(ctx, it.x, it.y + bob, 34, "#8ff8eb", 0.8);
      ctx.save(); ctx.strokeStyle = "rgba(220,255,252,0.55)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(it.x, it.y + bob, 25, 0, TAU); ctx.stroke(); ctx.restore();
    } else glow(ctx, it.x, it.y + bob, z, it.type === "star" ? "#ffd86b" : "#b48cff", 0.6);
    const img = art.get(ITEM_ART[it.type]);
    if (img) ctx.drawImage(img, it.x - z / 2, it.y + bob - z / 2, z, z);
  }
}

function drawCharacter(ctx, v, art, s, flight) {
  const d = v.defeat;
  let x = s.x, y = s.y, rot = v.rot, alpha = 1, scale = 1;
  if (d) {
    const k = Math.min(1, d.age / 1.2);
    if (d.cause === "energy") { alpha = 1 - k * 0.55; y += k * 10; }
    else { rot = d.rot + (v.reduced ? 0 : d.age * 7); scale = 1 - k * 0.45; alpha = 1 - k * 0.8; x = d.x; y = d.y; }
  }
  ctx.save(); ctx.translate(x, y); ctx.globalAlpha = alpha;
  if (s.shield && !d) { const img = art.get("effects/shield-pulse.svg"); const z = 74 + (v.reduced ? 0 : Math.sin(v.t * 4) * 4); ctx.globalAlpha = 0.55; if (img) ctx.drawImage(img, -z / 2, -z / 2, z, z); ctx.globalAlpha = alpha; }
  if (d && d.cause !== "energy") { ctx.rotate(rot); drawPose(ctx, art.get("character/surprised.webp"), CHAR_SIZE * 1.05 * scale); }
  else if (s.mode === "flight") {
    // Mirrored (not flipped upside down) when flying left, so the head always stays up.
    if (Math.cos(rot) < 0) { ctx.rotate(rot - Math.PI + FLIGHT_HEADING); ctx.scale(-1, 1); } else ctx.rotate(rot - FLIGHT_HEADING);
    drawFlight(ctx, art, v.look, { size: CHAR_SIZE * 1.1, flight });
  } else {
    ctx.rotate(rot);
    const sq = v.squash;
    ctx.scale(1 + sq * 0.12, 1 - sq * 0.1);
    const mood = d?.cause === "energy" ? { ...v.look, mood: "sad", moodUntil: v.t + 1 } : v.look;
    drawRig(ctx, art, mood, v.t, { size: CHAR_SIZE, pose: sq > 0 ? "capture" : "orbit", reduced: v.reduced });
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

// Draws one frame. `cw`, `ch` = canvas size in device pixels.
export function render(ctx, v, art, s, { cw, ch, flight }) {
  const regionAlpha = v.reduced ? 1 : v.regionT;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#080e25"; ctx.fillRect(0, 0, cw, ch);
  if (v.regionFrom != null && regionAlpha < 1) drawBackdrop(ctx, v, art, v.regionFrom, 1, cw, ch);
  drawBackdrop(ctx, v, art, v.region, v.regionFrom != null ? regionAlpha : 1, cw, ch);
  // World transform: width-fit on tall screens, height-fit on wide ones; the backdrop already covers the margins.
  const k = Math.min(cw / W, ch / H);
  const sx = v.shake > 0 && !v.reduced ? (rnd() - 0.5) * 12 * v.shake * k : 0;
  const sy = v.shake > 0 && !v.reduced ? (rnd() - 0.5) * 12 * v.shake * k : 0;
  ctx.setTransform(k, 0, 0, k, (cw - W * k) / 2 + sx, ch * v.anchor - v.camY * k + sy);
  for (const p of v.past) drawPlanet(ctx, v, art, p, { alpha: Math.max(0, p.fade) });
  drawPlanet(ctx, v, art, s.target, { ring: { color: "#d8c6ff", alpha: 0.55 } });
  drawPlanet(ctx, v, art, s.planet, { ring: { color: "#bfe9ff", alpha: 0.4 } });
  drawHazards(ctx, v, art, s);
  drawItems(ctx, v, art, s);
  if (s.mode === "orbit" && !v.defeat) drawExitWindow(ctx, v, s);
  drawTrail(ctx, v);
  for (const f of v.fx) {
    const img = art.get(f.img); if (!img) continue;
    const k2 = f.age / f.dur, sc = f.scale[0] + (f.scale[1] - f.scale[0]) * k2;
    ctx.globalAlpha = f.alpha[0] + (f.alpha[1] - f.alpha[0]) * k2;
    ctx.drawImage(img, f.x - f.size * sc / 2, f.y - f.size * sc / 2, f.size * sc, f.size * sc);
  }
  ctx.globalAlpha = 1;
  drawCharacter(ctx, v, art, s, flight);
  for (const p of v.particles) { ctx.globalAlpha = 1 - p.age / p.life; ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill(); }
  ctx.globalAlpha = 1;
  ctx.textAlign = "center";
  for (const q of v.popups) {
    ctx.globalAlpha = 1 - q.age / 1.1;
    ctx.font = `700 ${q.big ? 20 : 16}px ui-rounded, system-ui, sans-serif`;
    ctx.fillStyle = q.big ? "#ffe08a" : "#e9fbff";
    ctx.fillText(q.text, q.x, q.y - q.age * 34);
  }
  ctx.globalAlpha = 1;
  // Screen-space finish: vignette and the impact flash.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (v.tier !== "low") {
    // Vignette rendered at quarter size once per canvas size, then stretched (it is a smooth gradient).
    if (!v.vignette || v.vignette.w !== cw || v.vignette.h !== ch) {
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(cw / 4)); c.height = Math.max(1, Math.round(ch / 4));
      const x = c.getContext("2d");
      const g = x.createRadialGradient(c.width / 2, c.height * 0.55, Math.min(c.width, c.height) * 0.35, c.width / 2, c.height * 0.55, Math.max(c.width, c.height) * 0.8);
      g.addColorStop(0, "rgba(5,8,30,0)"); g.addColorStop(1, "rgba(5,8,30,0.55)");
      x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
      v.vignette = { w: cw, h: ch, c };
    }
    ctx.drawImage(v.vignette.c, 0, 0, cw, ch);
  }
  if (v.flash > 0 && !v.reduced) { ctx.fillStyle = `rgba(255,170,200,${v.flash * 0.25})`; ctx.fillRect(0, 0, cw, ch); }
  if (s.warp > 0) { ctx.fillStyle = "rgba(150,110,255,0.08)"; ctx.fillRect(0, 0, cw, ch); }
}
