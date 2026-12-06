// Canvas 2D drawing of "Saltos" with the v2 art. View only: it reads the game state and never writes it.
import { H, LANES, LANE_W, W, laneX, nextRow, playerPos } from "./miraiGame.js";
import { crumbleStage, scrollOf, spriteMood } from "./miraiGameView.js";

const SPRITE = 68;
const PLAT_W = 84;
const PLAT_H = 38;

// A layer that scrolls down forever: tiles alternate mirrored, so there is no seam where they meet.
function tile(ctx, img, offset) {
  const n = Math.floor(offset / H);
  const o = offset - n * H;
  for (let k = 0; k < 2; k += 1) {
    const y = o - H + k * H;
    const flipped = (n - 1 + k) & 1;
    ctx.save();
    if (flipped) { ctx.translate(0, y + H); ctx.scale(1, -1); ctx.drawImage(img, 0, 0, W, H); } else ctx.drawImage(img, 0, y, W, H);
    ctx.restore();
  }
}

const easeOutBack = (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;

export function draw(ctx, g, view, art) {
  const { img, player } = art;
  const dy = view.slide ?? 0; // while the "bottom" defeat plays the world keeps sliding (view only)
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = "#0f1226";
  ctx.fillRect(0, 0, W, H);
  if (img["parallax-far"]) tile(ctx, img["parallax-far"], scrollOf("far", g.t, view.reduced));
  if (img["parallax-mid"] && !view.lite) tile(ctx, img["parallax-mid"], scrollOf("mid", g.t, view.reduced));
  for (let l = 0; l < LANES; l += 1) { const lane = img[l % 2 ? "lane-b" : "lane-a"]; if (lane) ctx.drawImage(lane, l * LANE_W, 0, LANE_W, H); }
  if (view.flashLane != null && view.flash > 0) { ctx.fillStyle = `rgba(244,63,94,${0.38 * view.flash})`; ctx.fillRect(view.flashLane * LANE_W, 0, LANE_W, H); }

  const target = g.over ? null : nextRow(g);
  for (const r of g.rows) {
    if (view.hideRow === r.id) continue; // the platform that just broke is drawn as debris
    const x = laneX(r.lane);
    const y = r.y + dy;
    const stage = r.kind === "crumble" ? crumbleStage(r.crumble, view.crumbleInit.get(r.id)) : 0;
    const shake = r.crumble != null && !view.reduced ? Math.sin(g.t * 60) * 1.5 * (stage / 2) : 0;
    const sprite = r.kind === "crumble" ? img[`platform-crumble-${stage}`] : img["platform-normal"];
    if (sprite) ctx.drawImage(sprite, x - PLAT_W / 2 + shake, y - PLAT_H / 2, PLAT_W, PLAT_H);
    else { ctx.fillStyle = r.kind === "crumble" ? "#f59e0b" : view.color; ctx.beginPath(); ctx.roundRect(x - PLAT_W / 2, y - PLAT_H / 2, PLAT_W, PLAT_H, 12); ctx.fill(); }
    // Cues that do not depend on the color: a light rim (dark brand colors against the dark space), a dashed edge on crumbling
    // platforms and a white ring with a chevron on the target. They stay readable with any company color.
    ctx.save();
    ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(255,255,255,.45)"; ctx.beginPath(); ctx.roundRect(x - PLAT_W / 2 + shake, y - PLAT_H / 2, PLAT_W, PLAT_H, 12); ctx.stroke();
    if (r.kind === "crumble") { ctx.lineWidth = 2; ctx.setLineDash([5 - stage, 4 + stage]); ctx.strokeStyle = "#fde68a"; ctx.beginPath(); ctx.roundRect(x - PLAT_W / 2 + 2 + shake, y - PLAT_H / 2 + 2, PLAT_W - 4, PLAT_H - 4, 10); ctx.stroke(); }
    if (r === target) {
      ctx.lineWidth = 3; ctx.strokeStyle = "#fff"; ctx.beginPath(); ctx.roundRect(x - PLAT_W / 2 - 3, y - PLAT_H / 2 - 3, PLAT_W + 6, PLAT_H + 6, 14); ctx.stroke();
      ctx.lineWidth = 1; ctx.strokeStyle = "#0f1226"; ctx.beginPath(); ctx.roundRect(x - PLAT_W / 2 - 5, y - PLAT_H / 2 - 5, PLAT_W + 10, PLAT_H + 10, 16); ctx.stroke();
      ctx.lineWidth = 3; ctx.lineJoin = "round"; ctx.lineCap = "round"; ctx.strokeStyle = "#fff"; const bob = view.reduced ? 0 : Math.sin(g.t * 9) * 2;
      ctx.beginPath(); ctx.moveTo(x - 7, y - PLAT_H / 2 - 13 + bob); ctx.lineTo(x, y - PLAT_H / 2 - 20 + bob); ctx.lineTo(x + 7, y - PLAT_H / 2 - 13 + bob); ctx.stroke();
    }
    ctx.restore();
    if (r === target && img["target-glow"]) { ctx.globalAlpha = 0.65 + 0.35 * Math.sin(g.t * 9); ctx.drawImage(img["target-glow"], x - 45, y - 22, 90, 44); ctx.globalAlpha = 1; }
  }

  for (const d of view.dust) { const f = img[`land-dust-${Math.min(3, 1 + Math.floor(d.age / 0.1))}`]; if (f) { ctx.globalAlpha = Math.max(0, 1 - d.age / 0.3); ctx.drawImage(f, d.x - PLAT_W / 2, d.y - PLAT_H / 2 + 10, PLAT_W, PLAT_H); } }
  ctx.globalAlpha = 1;
  for (const d of view.debris) { const f = img[`crumble-debris-${d.id}`]; if (f) { ctx.save(); ctx.translate(d.x, d.y); ctx.rotate(d.rot); ctx.drawImage(f, -10, -10, 20, 20); ctx.restore(); } }

  // MirAI: the composed avatar with its outfit, on the arc of a hop or standing on its platform.
  const p = playerPos(g);
  const frame = view.defeatFrame;
  const mood = frame ? frame.mood : spriteMood({ hopping: p.hopping, landed: view.landed, over: g.over });
  const sprite = player[mood] ?? player.idle;
  const squash = view.reduced ? 1 : 1 - 0.18 * view.landed;
  const grow = view.reduced || view.appear >= 1 ? 1 : Math.max(0.01, easeOutBack(view.appear));
  const sh = SPRITE * squash * grow;
  const sw = (SPRITE / squash ** 0.5) * grow;
  const cx = p.x + (frame?.shake ?? 0);
  const cy = p.y + dy + (frame?.drop ?? 0) - 19 - SPRITE / 2 + 6;
  if (p.hopping && img["fall-trail"] && !view.reduced && !view.lite) { ctx.save(); ctx.globalAlpha = 0.55; ctx.translate(cx, cy + 20); ctx.scale(1, -1); ctx.drawImage(img["fall-trail"], -20, -8, 40, 64); ctx.restore(); }
  if (frame?.trail && img["fall-trail"]) { ctx.globalAlpha = 0.7 * frame.alpha; ctx.drawImage(img["fall-trail"], cx - 20, cy - 70, 40, 64); }
  ctx.save();
  ctx.globalAlpha = (frame?.alpha ?? 1) * Math.min(1, view.appear * 2.2);
  ctx.translate(cx, cy);
  if (frame?.spin) ctx.rotate(frame.spin);
  if (sprite) ctx.drawImage(sprite, -sw / 2, -sh / 2, sw, sh);
  else { ctx.fillStyle = view.color; ctx.beginPath(); ctx.arc(0, 0, SPRITE / 2.4, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
  ctx.globalAlpha = 1;

  for (const s of view.sparks) { const k = s.age / 0.5; if (img["combo-spark"]) { ctx.save(); ctx.globalAlpha = Math.max(0, 1 - k); ctx.translate(s.x, s.y - k * 16); ctx.rotate(k * 1.2); const z = 0.6 + k * 0.9; ctx.drawImage(img["combo-spark"], -24 * z, -24 * z, 48 * z, 48 * z); ctx.restore(); } }
  for (const q of view.particles) { ctx.globalAlpha = Math.max(0, 1 - q.age / q.life); ctx.fillStyle = q.color; ctx.beginPath(); ctx.arc(q.x, q.y, q.size, 0, Math.PI * 2); ctx.fill(); }
  ctx.globalAlpha = 1;
  for (const pop of view.popups) {
    ctx.globalAlpha = Math.max(0, 1 - pop.age);
    if (img["score-popup"]) ctx.drawImage(img["score-popup"], pop.x - 28, pop.y - pop.age * 36 - 14, 56, 22);
    ctx.fillStyle = "#fbbf24"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center"; ctx.fillText(pop.text, pop.x, pop.y - pop.age * 36 + 2);
  }
  ctx.globalAlpha = 1;
}
