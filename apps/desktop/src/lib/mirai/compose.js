// Composes the layered SVG avatar from registered layers. Pure string work (no DOM), so it runs the same in the browser,
// in a data URI and in tests. The brand color stays a CSS variable for inline use; `resolveTokens` bakes it for data URIs.
const inner = (svg) => /<svg[^>]*>([\s\S]*)<\/svg>/.exec(svg)?.[1] ?? "";

// The CSS animations of the avatar (blink, twinkle, states) hook onto these two ids of the packaged expressions.
const toClasses = (markup) => markup.replace(/ id="(mirai-eyes|mirai-spark)"/g, ' class="$1"');

// Gradient and group ids repeat across layers and across avatars on one page; prefix every id so none collide.
export function scopeIds(markup, uid) {
  const ids = [...markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  let out = markup;
  for (const id of new Set(ids)) out = out.split(`id="${id}"`).join(`id="${uid}-${id}"`).split(`url(#${id})`).join(`url(#${uid}-${id})`);
  return out;
}

// layers: [{ id, order, svg, wrap?: "css-class" }] -> the markup that goes inside <svg>. Layers are ordered by `order`.
export function composeInner(layers, { uid = "m" } = {}) {
  return [...layers].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((l) => {
    const body = scopeIds(toClasses(inner(l.svg)), `${uid}-${l.id}`);
    return l.wrap ? `<g class="${l.wrap}">${body}</g>` : body;
  }).join("");
}

export function composeLayers(layers, { uid = "m", color = null, title = "MirAI" } = {}) {
  const style = color ? ` style="--brand-primary:${color}"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" role="img" aria-label="${title}"${style}>${composeInner(layers, { uid })}</svg>`;
}

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, pct, b) => { const A = hex(a), B = hex(b); return `#${A.map((v, i) => Math.round((v * pct) / 100 + B[i] * (100 - pct) / 100).toString(16).padStart(2, "0")).join("")}`; };

// For <img src="data:..."> the page's CSS variables do not exist: replace var() and color-mix() with concrete colors.
export function resolveTokens(markup, color = "#7c3aed") {
  return markup.split("var(--brand-primary, #7c3aed)").join(color)
    .replace(/color-mix\(in srgb, (#[0-9a-fA-F]{6}) (\d+)%, (white|black)\)/g, (_, a, p, b) => mix(a, Number(p), b === "white" ? "#ffffff" : "#000000"));
}
