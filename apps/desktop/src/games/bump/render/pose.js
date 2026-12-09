// One character pose on its own small canvas (setup portraits, round and match results). Reads the same atlas, manifest
// and clip keyframes as the arena renderer, and applies the same D6 effect policy (clipEffect), so a portrait never shows
// art the arena would not.
import { EFFECT_ANCHORS, clipEffect, effectKind } from "../catalog.js";
import { bodyRegion, keyframeAt } from "./animation.js";

// char: { img, man }. ms: time into the clip. -> false when the art is not there yet.
export function drawPose(ctx, char, characterId, clipName, ms, w, h, { reduced = false, effects = true } = {}) {
  ctx.clearRect(0, 0, w, h);
  const man = char?.man, img = char?.img;
  if (!man || !img) return false;
  const clip = man.clips[clipName] ?? man.clips.idle;
  const region = man.regions[bodyRegion(characterId, clip, "front")] ?? man.regions[`${characterId}_direction_front`];
  if (!region) return false;
  const kf = keyframeAt(clip, ms);
  const [rx, ry, rw, rh] = region.rect, [l, t] = region.trim, [pvx, pvy] = region.pivot, [srcW, srcH] = region.sourceSize;
  const size = Math.min(w, h) * 0.98;
  const k = size / srcW;
  const ox = w / 2, oy = h * 0.94;
  const effect = effects ? clipEffect(characterId, clipName, clip) : null;
  const def = effect ? EFFECT_ANCHORS[effectKind(effect)] : null;
  const fx = effect && def ? man.regions[effect] : null;
  const drawFx = (layer) => {
    if (!fx || def.layer !== layer || !(kf.fxOpacity > 0)) return;
    const [ex, ey, ew, eh] = fx.rect;
    const fw = (def.width / 1.25) * size, fh = (fw * eh) / ew; // 1.25 = characterWidthWorld
    const cy = def.anchor === "body-centre" ? oy - size * 0.42 : oy;
    ctx.globalAlpha = kf.fxOpacity;
    ctx.drawImage(img, ex, ey, ew, eh, ox - fw / 2, cy - fh / 2, fw, fh);
    ctx.globalAlpha = 1;
  };
  drawFx("ground"); drawFx("back");
  ctx.save();
  ctx.translate(ox, oy + (reduced ? 0 : (kf.dy * size) / 200));
  ctx.globalAlpha = kf.opacity ?? 1;
  if (!reduced) { ctx.rotate(kf.rotation); ctx.scale(kf.sx, kf.sy); }
  ctx.drawImage(img, rx, ry, rw, rh, (l - pvx * srcW) * k, (t - pvy * srcH) * k, rw * k, rh * k);
  ctx.restore();
  drawFx("front");
  return true;
}
