// MirAI in Orbit, drawn from the package's cutouts. Orbiting: the front motion rig (arms about the shoulder pivots, head about
// the neck, all in the shared 320 px space of rig.json), with the suit variant, expression and accessory. Flying: the flight
// pose recolored to the suit (suit.js) wearing the head accessory. Amplitudes stay within rig.json's poses (max 9 degrees)
// so the shoulder seams do not open.
import { ACCESSORIES, SUITS, recolorPixels } from "./suit.js";

const RIG = { leftArm: [118, 191], rightArm: [202, 191], neck: [160, 181] };
const POSE = { idle: { arm: 4, head: 1.5, bob: 3 }, orbit: { arm: 7, head: 2, bob: 4 }, capture: { arm: 9, head: 2, bob: 5 } };
const DEG = Math.PI / 180;
// Where the front head top (halo/antenna art) lands on the flight pose, measured on the sprite: translate, rotate, scale.
export const FLIGHT_HEAD_FIT = Object.freeze({ x: 230, y: 64, rot: 0.3, scale: 0.98, from: [160, 52] });

const slotOf = (id) => ACCESSORIES.find((a) => a.id === id)?.slot ?? null;

// The flight pose for a suit, as a canvas (the original image for the default suit).
export function flightSprite(img, suitId) {
  const suit = SUITS.find((s) => s.id === suitId);
  if (!img || !suit || suitId === "default") return img;
  const c = document.createElement("canvas");
  c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
  const x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(img, 0, 0);
  const data = x.getImageData(0, 0, c.width, c.height);
  recolorPixels(data.data, c.width, suit.hue);
  x.putImageData(data, 0, 0);
  return c;
}

function layer(ctx, img, pivot, rot) {
  if (!img) return;
  ctx.save(); ctx.translate(pivot[0], pivot[1]); ctx.rotate(rot); ctx.translate(-pivot[0], -pivot[1]);
  ctx.drawImage(img, 0, 0, 320, 320);
  ctx.restore();
}

// Expression for this moment: transient moods win, then the blink, then the steady one.
export function expressionFor(look, t, reduced) {
  if (look.mood && t < look.moodUntil) return look.mood;
  if (!reduced && t % 4.1 < 0.12) return "blink";
  return look.steady ?? "neutral";
}

// Front rig centered at (0,0), `size` world px tall.
export function drawRig(ctx, art, look, t, { size, pose = "orbit", reduced = false }) {
  const p = POSE[pose] ?? POSE.orbit;
  const k = size / 320;
  const wave = reduced ? 0 : Math.sin(t * 4);
  ctx.save();
  ctx.scale(k, k);
  ctx.translate(-160, -170 + (reduced ? 0 : Math.sin(t * 3) * p.bob));
  const base = `character/${look.suit}`;
  layer(ctx, art.get(`${base}-left-arm.webp`), RIG.leftArm, wave * p.arm * DEG);
  layer(ctx, art.get(`${base}-right-arm.webp`), RIG.rightArm, -wave * p.arm * DEG);
  const torso = art.get(`${base}-torso.webp`);
  if (torso) ctx.drawImage(torso, 0, 0, 320, 320);
  if (slotOf(look.accessory) === "chest") { const pin = art.get(`wardrobe/${look.accessory}.svg`); if (pin) ctx.drawImage(pin, 0, 0, 320, 320); }
  ctx.save();
  ctx.translate(RIG.neck[0], RIG.neck[1]);
  ctx.rotate(reduced ? 0 : Math.sin(t * 2) * p.head * DEG);
  ctx.translate(-RIG.neck[0], -RIG.neck[1]);
  const head = art.get("character/head.webp");
  if (head) ctx.drawImage(head, 0, 0, 320, 320);
  const face = art.get(`character/expressions/${expressionFor(look, t, reduced)}.webp`) ?? art.get("character/expressions/neutral.webp");
  if (face) ctx.drawImage(face, 0, 0, 320, 320);
  if (slotOf(look.accessory) === "head") { const acc = art.get(`wardrobe/${look.accessory}.svg`); if (acc) ctx.drawImage(acc, 0, 0, 320, 320); }
  ctx.restore();
  ctx.restore();
}

// Flight pose centered at (0,0), heading along +x. The caller rotates to the velocity.
export function drawFlight(ctx, art, look, { size, flight }) {
  const k = size / 320;
  ctx.save();
  ctx.scale(k, k);
  ctx.translate(-160, -160);
  if (flight) ctx.drawImage(flight, 0, 0, 320, 320);
  if (slotOf(look.accessory) === "head") {
    const acc = art.get(`wardrobe/${look.accessory}.svg`);
    if (acc) {
      const f = FLIGHT_HEAD_FIT;
      ctx.translate(f.x, f.y); ctx.rotate(f.rot); ctx.scale(f.scale, f.scale); ctx.translate(-f.from[0], -f.from[1]);
      ctx.drawImage(acc, 0, 0, 320, 320);
    }
  }
  ctx.restore();
}

// A whole pose sprite (celebrate, surprised) centered at (0,0).
export function drawPose(ctx, img, size) { if (img) ctx.drawImage(img, -size / 2, -size / 2, size, size); }
