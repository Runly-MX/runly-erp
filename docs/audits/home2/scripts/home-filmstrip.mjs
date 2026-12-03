// Filmstrips of Home transitions from Chrome's screencast (real frames, real
// timing), composed into one image per interaction for review in documents.
// Usage: node docs/audits/home2/scripts/home-filmstrip.mjs <base> <storageState> <outDir> [dark] [mobile]
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, STATE, OUT, ...flags] = process.argv;
const dark = flags.includes("dark");
const mobile = flags.includes("mobile");
const size = mobile ? { width: 390, height: 760 } : { width: 1440, height: 900 };
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ storageState: STATE, viewport: size, isMobile: mobile, hasTouch: mobile, locale: "es-MX" });
await ctx.addInitScript(([id, isDark]) => {
  try {
    if (id) localStorage.setItem("runly-active-company", id);
    localStorage.setItem("runly-theme", JSON.stringify({ state: { isDark }, version: 0 }));
  } catch {}
}, [process.env.PERF_COMPANY_ID ?? "", dark]);
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
let frames = [];
cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
  frames.push({ t: metadata.timestamp * 1000, data });
  await cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
});

// fromEnd: time zero is when `action` resolves (e.g. the greeting attached), not when it starts.
async function capture(label, action, windowMs = 600, picks = 6, fromEnd = false) {
  frames = [];
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 70, everyNthFrame: 1 });
  await page.waitForTimeout(120);
  let t0 = Date.now();
  await action();
  if (fromEnd) t0 = Date.now() - 40;
  await page.waitForTimeout(windowMs);
  await cdp.send("Page.stopScreencast");
  if (frames.length === 0) return;
  const start = frames.find((f) => f.t >= t0 - 30) ?? frames[0];
  const chosen = [];
  for (let i = 0; i < picks; i += 1) {
    const target = start.t + (windowMs * i) / (picks - 1);
    chosen.push(frames.reduce((best, f) => (Math.abs(f.t - target) < Math.abs(best.t - target) ? f : best), frames[0]));
  }
  const cells = chosen
    .map((f) => `<figure><img src="data:image/jpeg;base64,${f.data}"><figcaption>+${Math.max(0, Math.round(f.t - start.t))} ms</figcaption></figure>`)
    .join("");
  const strip = await ctx.newPage();
  const w = mobile ? 260 : 420;
  await strip.setViewportSize({ width: (w + 12) * picks + 12, height: 800 });
  await strip.setContent(`<style>body{margin:0;padding:6px;background:#111;display:flex;gap:12px;font:12px system-ui;color:#ccc}figure{margin:0;width:${w}px}img{width:100%;display:block;border-radius:4px}figcaption{padding-top:4px;text-align:center}</style>${cells}`);
  await strip.waitForTimeout(200);
  const box = await strip.evaluate(() => ({ width: document.body.scrollWidth, height: document.body.scrollHeight }));
  await strip.screenshot({ path: path.join(OUT, `${label}${dark ? "-dark" : ""}${mobile ? "-mobile" : ""}.png`), clip: { x: 0, y: 0, ...box } });
  await strip.close();
}

// Entrance: the app boots first (splash), so the strip starts when the greeting is attached.
await page.goto(`${BASE}/app/m/runly.notes`, { waitUntil: "load" });
await page.waitForTimeout(4000);
await capture("entrance", async () => {
  await page.evaluate(() => window.history.pushState({}, "", "/app/home?view=inicio"));
  await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")));
  await page.locator("main h1").first().waitFor({ state: "attached", timeout: 120000 });
}, 500, 6, true);
await page.waitForTimeout(1500);
await capture("tab-switch", () => page.getByRole("tab", { name: mobile ? "Apps" : "Aplicaciones" }).first().click(), 450);
await page.waitForTimeout(800);
await capture("tab-back", () => page.getByRole("tab", { name: "Inicio" }).first().click(), 450);
await page.waitForTimeout(800);
await capture("composer-open", async () => {
  await page.getByRole("combobox").click();
}, 300, 5);
await capture("composer-type", () => page.getByRole("combobox").pressSequentially("not", { delay: 60 }), 900, 6);
await capture("composer-select", async () => {
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(90);
  await page.keyboard.press("ArrowDown");
}, 300, 5);
await capture("composer-close", () => page.keyboard.press("Escape").then(() => page.keyboard.press("Escape")), 300, 5);
await browser.close();
console.log("ok");
