// Rasterizes the Saltos art (v2 pack) for the canvas. Tintable pieces take the person's brand color; the player is the
// composed avatar with the outfit and color in force, one image per expression. Loaded when the game opens, released on close.
import { miraiAssets } from "./mirai/index.js";
import { characterParts } from "./mirai/character.js";
import { composeInner, resolveTokens } from "./mirai/compose.js";

const STATIC = ["lane-a", "lane-b", "parallax-far", "parallax-mid", "platform-crumble-0", "platform-crumble-1", "platform-crumble-2", "crumble-debris-1", "crumble-debris-2", "crumble-debris-3", "crumble-debris-4", "target-glow", "land-dust-1", "land-dust-2", "land-dust-3", "combo-spark", "fall-trail", "score-popup"];
const PLAYER_MOODS = ["idle", "happy", "wow", "dizzy", "defeated"];
const SCALE = 2; // rasterize at 2x of the 360 x 520 logical canvas

function toImage(svg) {
  const img = new Image();
  img.decoding = "async";
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return img.decode().then(() => img, () => null); // a piece that fails to decode is simply not drawn
}
const sized = (svg, w, h) => svg.replace(/<svg[^>]*>/, (t) => t.replace(/ (width|height)="[^"]*"/g, "").replace("<svg", `<svg width="${w}" height="${h}"`));
const dims = (svg) => { const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg); return m ? [Number(m[1]), Number(m[2])] : [1, 1]; };

async function raster(id, color) {
  const svg = await miraiAssets.load("game", id);
  if (!svg) return null;
  const [w, h] = dims(svg);
  return toImage(sized(resolveTokens(svg, color), w * SCALE, h * SCALE));
}

async function player(costume, color) {
  const worn = { hat: costume.hat, glasses: costume.glasses, extra: costume.extra };
  const first = characterParts(miraiAssets, worn);
  await Promise.all(first.missing.map((m) => miraiAssets.load(m.kind, m.id))); // the worn pieces are lazy
  const out = {};
  for (const mood of PLAYER_MOODS) {
    const { parts } = characterParts(miraiAssets, { ...worn, mood });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="${68 * SCALE}" height="${68 * SCALE}">${composeInner(parts, { uid: `g${mood}` })}</svg>`;
    out[mood] = await toImage(resolveTokens(svg, color));
  }
  return out;
}

// -> { img: { id -> HTMLImageElement | null }, player: { mood -> img }, dispose() }
export async function loadGameArt(costume, color) {
  const ids = [...STATIC, "platform-normal"];
  const [images, sprites] = await Promise.all([Promise.all(ids.map((id) => raster(id, color))), player(costume, color)]);
  const img = Object.fromEntries(ids.map((id, i) => [id, images[i]]));
  // The framed cards of the start and game-over screens are CSS backgrounds (the text on them stays live HTML).
  const ui = {};
  for (const [key, id] of [["start", "start-frame"], ["over", "game-over-frame"], ["ribbon", "new-best-ribbon"]]) {
    const svg = await miraiAssets.load("game", id);
    if (svg) ui[key] = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(resolveTokens(svg, color))}`;
  }
  return { img, ui, player: sprites, ready: true, dispose() { for (const i of [...Object.values(img), ...Object.values(sprites)]) if (i) i.src = ""; } };
}
