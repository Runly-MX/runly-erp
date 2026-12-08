// CX2: copy and download for Home conversation messages and results. Every helper reports the real outcome (true/false)
// so the caller says "Copiado" only when the browser actually copied. Nothing bypasses the browser's clipboard rules:
// the Clipboard API inside the user's click, and the standard copy command as the fallback where the API is missing
// (plain-HTTP instances, older WebViews).
import { saveBlob } from "../../../modules/runly.inventory/lib/save-blob.js";

// Markdown answer -> readable plain text (headings and emphasis go, list dashes stay, tables become tab-separated rows).
export function markdownToPlain(md) {
  return String(md ?? "")
    .replace(/```[a-z]*\n?/gi, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{0,}:?\s*$/gm, "")
    .replace(/^\|(.*)\|\s*$/gm, (_, row) => row.split("|").map((c) => c.trim()).join("\t"))
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function legacyCopy(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  area.remove();
  return ok;
}

export async function copyText(text) {
  const value = String(text ?? "");
  if (!value) return false;
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(value); return true; }
  } catch { /* permission or focus: try the copy command */ }
  return legacyCopy(value);
}

// A PNG the browser builds while the copy is pending: Safari only accepts a ClipboardItem created inside the click,
// with the image as a promise. -> true | false
export async function copyPng(pngPromise) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": pngPromise })]);
    return true;
  } catch {
    return false;
  }
}
export const canCopyImages = () => typeof navigator !== "undefined" && Boolean(navigator.clipboard?.write) && typeof ClipboardItem !== "undefined";

export function downloadText(name, text, type = "text/markdown") {
  saveBlob(new Blob([text], { type: `${type};charset=utf-8` }), name);
}

// ---- charts (recharts draws SVG) ---------------------------------------------------------------------------------

const PAINT = ["fill", "stroke", "stroke-width", "stroke-dasharray", "opacity", "fill-opacity", "font-size", "font-family", "font-weight", "text-anchor", "dominant-baseline"];

// The chart as a standalone SVG: theme variables resolved to their current values (light or dark), an opaque
// background of the theme, and the legend written in when the chart keeps it outside the SVG (pie).
export function chartSvg(container, { legend = [], title = "" } = {}) {
  const svg = container?.querySelector("svg.recharts-surface") ?? container?.querySelector("svg");
  if (!svg) return null;
  const { width, height } = svg.getBoundingClientRect();
  const clone = svg.cloneNode(true);
  const src = [svg, ...svg.querySelectorAll("*")];
  const dst = [clone, ...clone.querySelectorAll("*")];
  src.forEach((el, i) => {
    const cs = getComputedStyle(el);
    for (const p of PAINT) {
      const v = cs.getPropertyValue(p);
      if (v && v !== "normal") dst[i].setAttribute(p, v);
    }
    dst[i].removeAttribute("class");
  });
  const styles = getComputedStyle(container);
  const bg = getComputedStyle(document.body).backgroundColor || "#ffffff";
  const ink = styles.color || "#111827";
  const legendWidth = legend.length ? 240 : 0;
  const head = title ? 28 : 0;
  const w = Math.ceil(width + legendWidth);
  const h = Math.ceil(Math.max(height, legend.length * 22 + 16) + head);
  const NS = "http://www.w3.org/2000/svg";
  const out = document.createElementNS(NS, "svg");
  out.setAttribute("xmlns", NS);
  out.setAttribute("width", String(w));
  out.setAttribute("height", String(h));
  out.setAttribute("viewBox", `0 0 ${w} ${h}`);
  const rect = document.createElementNS(NS, "rect");
  Object.entries({ width: w, height: h, fill: bg }).forEach(([k, v]) => rect.setAttribute(k, String(v)));
  out.appendChild(rect);
  const text = (x, y, value, extra = {}) => {
    const t = document.createElementNS(NS, "text");
    Object.entries({ x, y, fill: ink, "font-size": 13, "font-family": styles.fontFamily, ...extra }).forEach(([k, v]) => t.setAttribute(k, String(v)));
    t.textContent = value;
    out.appendChild(t);
  };
  if (title) text(8, 18, title, { "font-size": 14, "font-weight": 600 });
  const body = document.createElementNS(NS, "g");
  body.setAttribute("transform", `translate(0 ${head})`);
  body.appendChild(clone);
  out.appendChild(body);
  legend.forEach((item, i) => {
    const y = head + 16 + i * 22;
    const dot = document.createElementNS(NS, "rect");
    Object.entries({ x: width + 12, y: y - 9, width: 10, height: 10, rx: 5, fill: item.color }).forEach(([k, v]) => dot.setAttribute(k, String(v)));
    out.appendChild(dot);
    text(width + 28, y, `${item.label}: ${item.value}`);
  });
  return { svg: new XMLSerializer().serializeToString(out), width: w, height: h };
}

// SVG text -> PNG blob at 2x, same dimensions and colors as on screen.
export function svgToPng({ svg, width, height }, scale = 2) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = width * scale;
      canvas.height = height * scale;
      const g = canvas.getContext("2d");
      g.scale(scale, scale);
      g.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(url);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No se pudo generar la imagen."))), "image/png");
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No se pudo generar la imagen.")); };
    img.src = url;
  });
}
