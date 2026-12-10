// Runly Bump Canvas 2D renderer (2.5D). Reads sim state, never writes it: no physics here. Draw order from the E09 arena
// contract: sky, falling actors behind the terrain, tiles by depth, inspector ground layer, actors + crystal by depth,
// markers on top. Stable/warning tiles and the sky are cached in layers (one 1:1 copy per frame instead of 37 scaled
// draws, the cost that matters on software raster); only collapsing tiles and actors are drawn live.
import { BODY, DT, FALL, TILE } from "../../../../../shared/games/bump/constants.js";
import { crystalActive } from "../../../../../shared/games/bump/arena.js";
import { ARENA_ART, EFFECT_ANCHORS, IDENTITY, clipEffect, effectKind } from "../catalog.js";
import { createCamera } from "./projection.js";
import { bodyRegion, clipFor, clipTimeMs, directionOf, keyframeAt, matchPose } from "./animation.js";
import { shapePath, stackBadges, textOn } from "./identity.js";
import { easeView, frameTarget, maxScaleFor } from "./framing.js";
import { fxFrame } from "./vfx.js";
import { MARKER_VIEW } from "./markers.js";

const SQRT3 = Math.sqrt(3);
const newCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

// Cell `i` of a horizontal strip of square cells (A07 effects), centred on (x, y), drawn `w` px wide.
function drawCell(ctx, img, i, x, y, w) {
  const c = img.naturalHeight;
  ctx.drawImage(img, i * c, 0, c, c, x - w / 2, y - w / 2, w, w);
}
// Over-head badge: the A5 symbol is drawn this many CSS px wide at least (its white centre holds the digit; the art
// team asks for 24 px or more), and the number takes this share of the symbol.
const BADGE_MIN = 28, BADGE_DIGIT = 0.33;

function drawFrame(ctx, img, frame, x, y, w, anchor = [0.5, 0.5]) {
  const [fx, fy, fw, fh] = frame.rect;
  const h = (w * fh) / fw;
  ctx.drawImage(img, fx, fy, fw, fh, x - w * anchor[0], y - h * anchor[1], w, h);
}

export function createRenderer() {
  let sky = null, skyKey = "", tiles = null, tilesKey = "";

  function skyLayer(w, h, img) {
    const key = `${w}x${h}:${img?.src ?? ""}`;
    if (key === skyKey && sky) return sky;
    sky ??= newCanvas(w, h);
    sky.width = w; sky.height = h;
    const c = sky.getContext("2d");
    c.fillStyle = "#3a5fb0"; c.fillRect(0, 0, w, h);
    if (img) { const k = Math.max(w / img.naturalWidth, h / img.naturalHeight); const iw = img.naturalWidth * k, ih = img.naturalHeight * k; c.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih); }
    skyKey = key;
    return sky;
  }

  function tileFrameName(t, R, def) {
    if (t.state === "warning" || t.state === "breaking") return def.tile.warning;
    return t.ring === R ? def.tile.outer : def.tile.inner;
  }

  // Stable/warning tiles in a cached layer with a margin around the canvas. While the framing camera moves, the layer is
  // drawn scaled and shifted (one drawImage) and re-rasterised at most every TILE_REDRAW_MS, or at once when tiles change
  // or the camera settles: 37 tile draws per frame is the cost that matters on software raster.
  const TILE_REDRAW_MS = 250;
  let tilesCam = null, tilesAt = -1e9, tilesPad = 0;
  function drawTiles(ctx, w, h, st, cam, arena, def, nowMs) {
    const a = st.arena;
    const key = `${w}x${h}:${arena.img ? 1 : 0}:${a.tiles.map((t) => (t.state === "breaking" || t.state === "gone" ? "g" : t.state[0])).join("")}`;
    const still = tilesCam && Math.abs(cam.scale / tilesCam.scale - 1) < 1e-4 && Math.abs(cam.cx - tilesCam.cx) < 0.05 && Math.abs(cam.cy - tilesCam.cy) < 0.05;
    if (!(key === tilesKey && tiles && (still || (!cam.settled && nowMs - tilesAt < TILE_REDRAW_MS)))) {
      tilesPad = Math.round(Math.max(w, h) * 0.15);
      tiles ??= newCanvas(1, 1);
      tiles.width = w + 2 * tilesPad; tiles.height = h + 2 * tilesPad;
      const c = tiles.getContext("2d");
      c.translate(tilesPad, tilesPad);
      const order = a.tiles.filter((t) => t.state === "stable" || t.state === "warning").sort((p, q) => p.y - q.y || p.x - q.x);
      const tw = def.tile.widthWorld * cam.scale;
      for (const t of order) {
        const [sx, sy] = cam.toScreen(t.x, t.y);
        const frame = arena.img && arena.man?.frames[tileFrameName(t, a.radius, def)];
        if (frame) drawFrame(c, arena.img, frame, sx, sy, tw, def.tile.anchor);
        else { hexPath(c, cam, t.x, t.y); c.fillStyle = t.ring === a.radius ? "#8b6fd6" : "#4cc9f0"; c.fill(); }
      }
      tilesKey = key; tilesCam = { scale: cam.scale, cx: cam.cx, cy: cam.cy }; tilesAt = nowMs;
    }
    const k = cam.scale / tilesCam.scale;
    ctx.drawImage(tiles, cam.cx - (tilesCam.cx + tilesPad) * k, cam.cy - (tilesCam.cy + tilesPad) * k, tiles.width * k, tiles.height * k);
  }

  function hexPath(c, cam, x, y) {
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const vx = [1, 0.5, -0.5, -1, -0.5, 0.5][i], vy = [0, SQRT3 / 2, SQRT3 / 2, 0, -SQRT3 / 2, -SQRT3 / 2][i];
      const [sx, sy] = cam.toScreen(x + vx, y + vy);
      if (i) c.lineTo(sx, sy); else c.moveTo(sx, sy);
    }
    c.closePath();
  }

  function drawEffect(ctx, img, man, regionName, sx, sy, size, cam, p, alpha) {
    const kind = effectKind(regionName);
    const def = EFFECT_ANCHORS[kind];
    const region = man.regions[regionName];
    if (!def || !region || alpha <= 0) return;
    const [rx, ry, rw, rh] = region.rect;
    const w = def.width * cam.scale, h = (w * rh) / rw;
    let x = sx, y = sy;
    if (def.anchor === "body-centre") y -= size * 0.42;
    if (def.anchor === "trail-back") { x -= p.fx * size * 0.45; y -= size * 0.3 + p.fy * size * 0.45 * cam.yc; }
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, rx, ry, rw, rh, x - w / 2, y - h / 2, w, h);
    ctx.globalAlpha = 1;
  }

  function braceIndicator(ctx, cam, p, sx, sy, ratio) {
    const rx = (BODY.radius + 0.14) * cam.scale, ry = rx * cam.yc;
    ctx.fillStyle = "rgba(150, 235, 255, 0.18)";
    ctx.beginPath(); ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.lineWidth = Math.max(2 * ratio, cam.scale * 0.05);
    ctx.strokeStyle = "#e6fbff";
    ctx.stroke();
    const th = Math.atan2(p.fy, p.fx);
    ctx.lineWidth = Math.max(4 * ratio, cam.scale * 0.11);
    ctx.beginPath(); ctx.ellipse(sx, sy, rx, ry, 0, th - 0.9, th + 0.9); ctx.stroke();
  }

  function drawActor(ctx, frame, p, x, y, drop, fade) {
    const { cam, art, opts, view } = frame;
    const c = art.chars[p.characterId];
    const [sx, sy0] = cam.toScreen(x, y);
    const sy = sy0 + drop;
    const size = frame.def.characterWidthWorld * cam.scale;
    const id = IDENTITY[p.slot % IDENTITY.length];
    const supported = p.state !== "falling";
    const fx = frame.fx ?? {};
    if (supported) {
      // A3 contact shadow when loaded (one shadow, never both): the 2:1 sprite fills the projected ellipse the procedural
      // shadow used, widened for its soft falloff; the pivot stays the contact point, collisions are untouched.
      if (fx.shadow) { const w = size * 0.78, h = w * cam.yc; ctx.drawImage(fx.shadow, sx - w / 2, sy - h / 2, w, h); }
      else { ctx.fillStyle = "rgba(15, 30, 70, 0.32)"; ctx.beginPath(); ctx.ellipse(sx, sy, size * 0.3, size * 0.3 * cam.yc, 0, 0, Math.PI * 2); ctx.fill(); }
      // Ground identity (F06-P U3): a thick slot-colour ring, the slot shape flat on the ground in front of the feet, and a
      // second white ring for the local player. Readable in clusters, where over-head badges have to move away.
      const rx = BODY.radius * cam.scale, ry = rx * cam.yc, lw = Math.max(3 * frame.ratio, cam.scale * 0.06);
      const mine = p.slot === opts.me;
      if (mine) { ctx.lineWidth = lw * 0.7; ctx.strokeStyle = "#ffffff"; ctx.beginPath(); ctx.ellipse(sx, sy, rx + lw * 1.1, ry + lw * 1.1 * cam.yc, 0, 0, Math.PI * 2); ctx.stroke(); }
      ctx.lineWidth = lw; ctx.strokeStyle = id.color;
      ctx.beginPath(); ctx.ellipse(sx, sy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
      const pr = Math.max(6 * frame.ratio, cam.scale * 0.15);
      const plate = fx.markers?.get(id.shape, id.color, mine);
      ctx.save(); ctx.translate(sx, sy + ry); ctx.scale(1, cam.yc);
      if (plate) { const b = pr * 2.3 * (MARKER_VIEW.size / 64); ctx.drawImage(plate, -b / 2, -b / 2, b, b); }
      else {
        shapePath(ctx, id.shape, 0, 0, pr); ctx.fillStyle = id.color; ctx.fill();
        ctx.lineWidth = Math.max(1.5 * frame.ratio, pr * 0.18); ctx.strokeStyle = mine ? "#ffffff" : "rgba(8, 14, 40, 0.85)"; ctx.stroke();
      }
      ctx.restore();
      if (p.state === "brace") {
        // A4b shimmer (universal, behind the body, 0.57 compression already in the art) under the competitive indicator,
        // which stays as it was; reduced motion or the low tier keep the indicator alone.
        if (fx.brace && opts.effects && !opts.reduced) {
          const rx2 = (BODY.radius + 0.14) * cam.scale * 1.3;
          drawCell(ctx, fx.brace, fxFrame("brace", opts.nowMs), sx, sy, rx2 * 2 * (256 / 240));
        }
        braceIndicator(ctx, cam, p, sx, sy, frame.ratio);
      }
    }
    if (!c?.img || !c.man) {
      ctx.fillStyle = id.color; ctx.globalAlpha = fade;
      ctx.beginPath(); ctx.arc(sx, sy - size * 0.3, size * 0.3, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      return;
    }
    const hit = view.hits.get(p.slot);
    const hitInfo = hit ? { kind: hit.kind, ageMs: opts.nowMs - hit.at } : null;
    // A mode pose (victory at a round end) replaces the state clip; its time runs from the phase start.
    const pose = supported ? matchPose(frame.st.mode, p.slot) : null;
    const clipName = pose ?? clipFor(p, hitInfo);
    const clip = c.man.clips[clipName] ?? c.man.clips.idle;
    const ms = pose ? (frame.st.mode.phaseTicks + frame.alpha) * DT * 1000 : clipTimeMs(clipName, p, opts.worldMs, frame.alpha, hitInfo);
    const kf = keyframeAt(clip, ms);
    const reduced = opts.reduced;
    const dir = directionOf(p.fx, p.fy);
    const region = c.man.regions[bodyRegion(p.characterId, clip, dir)] ?? c.man.regions[`${p.characterId}_direction_front`];
    const effect = opts.effects ? clipEffect(p.characterId, clipName, clip) : null;
    const layer = effect ? EFFECT_ANCHORS[effectKind(effect)]?.layer : null;
    const fxAlpha = fade * (kf.fxOpacity ?? 0);
    if (effect && (layer === "ground" || layer === "back")) drawEffect(ctx, c.img, c.man, effect, sx, sy, size, cam, p, fxAlpha);
    if (region) {
      const [rx, ry, rw, rh] = region.rect, [l, t] = region.trim, [pvx, pvy] = region.pivot, [srcW, srcH] = region.sourceSize;
      const k = size / srcW;
      ctx.save();
      ctx.translate(sx, sy + (reduced ? 0 : (kf.dy * size) / 200));
      ctx.globalAlpha = fade * kf.opacity;
      if (!reduced) { ctx.rotate(kf.rotation); ctx.scale(kf.sx, kf.sy); }
      ctx.drawImage(c.img, rx, ry, rw, rh, (l - pvx * srcW) * k, (t - pvy * srcH) * k, rw * k, rh * k);
      ctx.restore();
    }
    if (effect && layer === "front") drawEffect(ctx, c.img, c.man, effect, sx, sy, size, cam, p, fxAlpha);
  }

  // A4 impacts at the contact point (midway between the two bodies when first drawn, then fixed), at body height; A6
  // celebration over the round winner. Same on-screen size in both tiers (sizes from the character width, never from the
  // texture). A celebration whose strip is still loading waits up to 400 ms, then is skipped.
  function drawVfx(ctx, frame, pos) {
    const { cam, st, opts, fx = {} } = frame;
    const size = frame.def.characterWidthWorld * cam.scale;
    for (const f of frame.vfx.live(opts.nowMs)) {
      if (f.kind === "impact") {
        if (!fx.impact || !opts.effects) continue;
        if (!f.pos) {
          const a = st.players[f.a], b = st.players[f.b];
          if (!a || !b) { f.at = -1e9; continue; }
          const [ax, ay] = pos(a), [bx, by] = pos(b);
          f.pos = [(ax + bx) / 2, (ay + by) / 2];
        }
        const [x, y] = cam.toScreen(f.pos[0], f.pos[1]);
        drawCell(ctx, fx.impact, fxFrame("impact", opts.nowMs - f.at), x, y - size * 0.42, size * 1.1);
      } else if (f.kind === "celebration") {
        if (!fx.celebration) { f.at = opts.nowMs - (opts.nowMs - (f.created ?? f.at) > 400 ? 1e9 : 0); continue; }
        const p = st.players[f.slot];
        if (!p || p.state === "out" || p.state === "falling") continue;
        const [x, y] = cam.toScreen(...pos(p));
        drawCell(ctx, fx.celebration, fxFrame("celebration", opts.nowMs - f.at), x, y - size * 0.5, size * 2.2);
      }
    }
  }

  // Over-head badges: shape + number + colour, plus a name tag when it fits. Names only with up to 4 participants; with more,
  // only the local player gets a tag ("Tú"). Badges of a cluster are stacked (stackBadges) with a stem back to the head.
  function markers(ctx, frame, list) {
    const { cam, ratio, opts } = frame;
    const size = frame.def.characterWidthWorld * cam.scale;
    const sprites = frame.fx?.markers?.ready() ? frame.fx.markers : null;
    // With the A5 sprite the badge grows so its white centre holds the digit; the canvas shapes keep the F06-P size.
    const r = sprites ? Math.max((BADGE_MIN / 2) * ratio, cam.scale * 0.21) : Math.max(9 * ratio, cam.scale * 0.15);
    const nameFont = `650 ${Math.round(Math.max(11 * ratio, r * 0.9))}px system-ui, sans-serif`;
    ctx.font = nameFont;
    const items = list.map(({ p, x, y }) => {
      const [sx, sy] = cam.toScreen(x, y);
      const mine = p.slot === opts.me;
      const label = mine && frame.st.players.length > 1 ? "Tú" : frame.st.players.length <= 4 ? p.name : null;
      const tw = label ? ctx.measureText(label).width + 10 * ratio : 0, th = label ? Math.max(16 * ratio, r * 1.3) : 0;
      return { p, mine, label, tw, th, x: sx, head: sy - size * 0.98, y: sy - size * 0.98, w: Math.max(2.2 * r, tw), h: 2 * r + (label ? th + 3 * ratio : 0) };
    });
    const bottoms = stackBadges(items, 2 * ratio);
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    items.forEach((it, i) => {
      const id = IDENTITY[it.p.slot % IDENTITY.length];
      const bottom = bottoms[i], by = bottom - r, sx = it.x;
      if (it.head - bottom > r * 0.5) {
        ctx.strokeStyle = "rgba(8, 14, 40, 0.7)"; ctx.lineWidth = Math.max(2 * ratio, r * 0.18);
        ctx.beginPath(); ctx.moveTo(sx, it.head); ctx.lineTo(sx, bottom); ctx.stroke();
      }
      const badge = sprites?.get(id.shape, id.color, it.mine);
      if (badge) {
        const b = 2 * r * (MARKER_VIEW.size / 64);
        ctx.drawImage(badge, sx - b / 2, by - b / 2, b, b);
        ctx.fillStyle = "#141b39";
        ctx.font = `800 ${Math.round(2 * r * BADGE_DIGIT)}px system-ui, sans-serif`;
      } else {
        shapePath(ctx, id.shape, sx, by, r);
        ctx.fillStyle = id.color; ctx.fill();
        ctx.lineWidth = (it.mine ? 3 : 1.5) * ratio; ctx.strokeStyle = it.mine ? "#ffffff" : "rgba(8, 14, 40, 0.85)"; ctx.stroke();
        ctx.fillStyle = textOn(id.color);
        ctx.font = `700 ${Math.round(r * 1.05)}px system-ui, sans-serif`;
      }
      ctx.fillText(String(it.p.slot + 1), sx, by + r * 0.06);
      if (!it.label) return;
      ctx.font = nameFont;
      const ly = by - r - it.th / 2 - 3 * ratio;
      ctx.fillStyle = it.mine ? "rgba(255, 255, 255, 0.94)" : "rgba(8, 14, 40, 0.72)";
      ctx.beginPath(); ctx.roundRect(sx - it.tw / 2, ly - it.th / 2, it.tw, it.th, 4 * ratio); ctx.fill();
      ctx.fillStyle = it.mine ? "#0b1020" : "#ffffff"; ctx.fillText(it.label, sx, ly + ratio);
    });
  }

  // The camera: the fixed whole-island fit unless the caller asks for framing (opts.frame = { insets }), then the view
  // eases toward the box around the standing players. Reduced motion frames the live tiles instead and never eases.
  let view = null, viewAt = 0, lastTarget = null;
  function cameraFor(frame, def) {
    const { st, width: w, height: h, opts } = frame;
    if (!opts.frame) { view = lastTarget = null; return Object.assign(createCamera(w, h, st.arena.radius, def.projection), { settled: true }); }
    const yc = def.projection.yCompression;
    const points = opts.reduced
      ? st.arena.tiles.filter((t) => t.state !== "gone").map((t) => [t.x, t.y])
      : st.players.filter((p) => p.state !== "out" && p.state !== "falling").map((p) => [p.x, p.y]);
    const target = frameTarget({ width: w, height: h, radius: st.arena.radius, yc, insets: opts.frame.insets, points, maxScale: maxScaleFor(frame.ratio), prev: lastTarget });
    lastTarget = target;
    view = easeView(view, target, (opts.nowMs - viewAt) / 1000, { snap: opts.reduced || !viewAt || opts.nowMs - viewAt > 500 });
    viewAt = opts.nowMs;
    return Object.assign(createCamera(w, h, st.arena.radius, def.projection, view), { settled: view === target });
  }

  function arrow(ctx, x0, y0, x1, y1, color, width) {
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    const a = Math.atan2(y1 - y0, x1 - x0), s = width * 3.5;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - Math.cos(a - 0.45) * s, y1 - Math.sin(a - 0.45) * s); ctx.lineTo(x1 - Math.cos(a + 0.45) * s, y1 - Math.sin(a + 0.45) * s); ctx.fill();
  }

  // frame: { st, prev (Map slot -> {x, y}), alpha, art, view, opts, width, height, ratio, fx?, vfx? }
  // fx: optional premium layers { shadow, brace, impact, celebration (images), markers (createMarkerSprites) }; vfx: createVfx().
  function render(ctx, frame) {
    const { st, width: w, height: h, art, opts, view } = frame;
    const def = ARENA_ART[st.arenaId];
    const cam = cameraFor(frame, def);
    Object.assign(frame, { cam, def });
    const pos = (p) => { const q = frame.prev.get(p.slot); return q ? [q.x + (p.x - q.x) * frame.alpha, q.y + (p.y - q.y) * frame.alpha] : [p.x, p.y]; };

    ctx.drawImage(skyLayer(w, h, art.sky), 0, 0);
    // Falling actors sink behind the terrain.
    for (const p of st.players) {
      if (p.state !== "falling") continue;
      const k = Math.min(1, (p.stateTicks + frame.alpha) / FALL.ticks);
      const [x, y] = pos(p);
      drawActor(ctx, frame, p, x, y, k * k * cam.scale * 2.2, 1 - k);
    }
    drawTiles(ctx, w, h, st, cam, art.arena, def, opts.nowMs ?? 0);
    const tw = def.tile.widthWorld * cam.scale;
    for (const t of st.arena.tiles) {
      const [sx, sy] = cam.toScreen(t.x, t.y);
      if (t.state === "warning" && art.arena.img) {
        const crack = art.arena.man.frames[def.tile.crack];
        const pulse = opts.reduced ? 1 : 0.65 + 0.35 * Math.sin((t.t / TILE.warningTicks) * Math.PI * 6);
        ctx.globalAlpha = pulse;
        if (crack) drawFrame(ctx, art.arena.img, crack, sx, sy, tw * 0.8, [0.5, 0.5]);
        ctx.globalAlpha = 1;
      } else if (t.state === "breaking" && art.arena.img) {
        const k = (t.t + frame.alpha) / TILE.breakingTicks;
        const tile = art.arena.man.frames[def.tile.warning], shards = art.arena.man.frames[def.tile.shards];
        ctx.globalAlpha = Math.max(0, 1 - k);
        if (tile) drawFrame(ctx, art.arena.img, tile, sx, sy + k * cam.scale * 0.9, tw, def.tile.anchor);
        ctx.globalAlpha = Math.min(1, 1.4 - k);
        if (shards && opts.effects) drawFrame(ctx, art.arena.img, shards, sx, sy - cam.scale * 0.1, tw * 0.9, [0.5, 0.5]);
        ctx.globalAlpha = 1;
      }
    }
    const insp = opts.inspector;
    if (insp.tiles) {
      ctx.font = `${Math.round(10 * frame.ratio)}px ui-monospace, monospace`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      for (const t of st.arena.tiles) {
        hexPath(ctx, cam, t.x, t.y);
        ctx.lineWidth = frame.ratio; ctx.strokeStyle = { stable: "rgba(255,255,255,0.55)", warning: "#ffd166", breaking: "#ff5d73", gone: "rgba(255,93,115,0.35)" }[t.state]; ctx.stroke();
        const [sx, sy] = cam.toScreen(t.x, t.y);
        ctx.fillStyle = "#ffffff"; ctx.fillText(`${t.q},${t.r}`, sx, sy);
      }
    }

    // Actors and the crystal, by depth.
    const items = st.players.filter((p) => p.state !== "falling" && p.state !== "out").map((p) => { const [x, y] = pos(p); return { y, draw: () => drawActor(ctx, frame, p, x, y, 0, 1) }; });
    const crystalOn = crystalActive(st.arena);
    if (crystalOn && art.arena.img) {
      const frameC = art.arena.man.frames[def.crystal.frame];
      const c = st.arena.crystal;
      const fade = c.state === "retiring" ? Math.max(0, 1 - c.t / (TILE.warningTicks + TILE.breakingTicks)) : 1;
      items.push({ y: 0, draw: () => { const [sx, sy] = cam.toScreen(0, 0); ctx.globalAlpha = 0.25 + 0.75 * fade; if (frameC) drawFrame(ctx, art.arena.img, frameC, sx, sy, def.crystal.widthWorld * cam.scale, def.crystal.anchor); ctx.globalAlpha = 1; } });
    }
    items.sort((a, b) => a.y - b.y).forEach((it) => it.draw());
    if (frame.vfx && !opts.reduced) drawVfx(ctx, frame, pos);

    if (insp.collisions || insp.pivots || insp.vectors) {
      const lw = Math.max(1.5 * frame.ratio, 1);
      for (const p of st.players) {
        if (p.state === "out") continue;
        const [x, y] = pos(p);
        const [sx, sy] = cam.toScreen(x, y);
        if (insp.collisions) {
          ctx.lineWidth = lw; ctx.strokeStyle = p.state === "falling" ? "rgba(255,93,115,0.7)" : "#7CFFB2";
          ctx.beginPath(); ctx.ellipse(sx, sy, BODY.radius * cam.scale, BODY.radius * cam.scale * cam.yc, 0, 0, Math.PI * 2); ctx.stroke();
        }
        if (insp.pivots) { ctx.strokeStyle = "#ffffff"; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(sx - 6 * frame.ratio, sy); ctx.lineTo(sx + 6 * frame.ratio, sy); ctx.moveTo(sx, sy - 6 * frame.ratio); ctx.lineTo(sx, sy + 6 * frame.ratio); ctx.stroke(); }
        if (insp.vectors && (p.vx || p.vy)) { const [ex, ey] = cam.toScreen(x + p.vx * 0.3, y + p.vy * 0.3); arrow(ctx, sx, sy, ex, ey, "#ffd166", lw); }
      }
      if (insp.collisions && crystalOn) { const [sx, sy] = cam.toScreen(0, 0); ctx.strokeStyle = "#ff9ff3"; ctx.lineWidth = lw; ctx.beginPath(); ctx.ellipse(sx, sy, st.arena.crystalRadius * cam.scale, st.arena.crystalRadius * cam.scale * cam.yc, 0, 0, Math.PI * 2); ctx.stroke(); }
      if (insp.vectors) for (const im of view.impulses) {
        const age = opts.nowMs - im.at;
        if (age > 700) continue;
        const p = st.players[im.target];
        if (!p) continue;
        const [x, y] = pos(p);
        const [sx, sy] = cam.toScreen(x, y), [ex, ey] = cam.toScreen(x + im.nx * im.impulse * 0.12, y + im.ny * im.impulse * 0.12);
        ctx.globalAlpha = 1 - age / 700; arrow(ctx, sx, sy, ex, ey, "#ff5d73", lw * 1.6); ctx.globalAlpha = 1;
      }
    }

    markers(ctx, frame, st.players.filter((p) => p.state !== "out" && p.state !== "falling").map((p) => { const [x, y] = pos(p); return { p, x, y }; }));
    return cam;
  }

  function release() {
    for (const c of [sky, tiles]) if (c) { c.width = 0; c.height = 0; }
    sky = null; tiles = null; skyKey = ""; tilesKey = ""; tilesCam = null; view = null; viewAt = 0;
  }

  return { render, release };
}

