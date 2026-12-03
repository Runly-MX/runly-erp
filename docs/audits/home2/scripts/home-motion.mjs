// Motion and flash evidence for the Home (H1.1+). Records short videos of the
// entrance, view switches and typing, and samples the top bar search on every
// animation frame from navigation start, so a momentary wrong state is caught
// objectively rather than by eye.
// Usage: node docs/audits/home2/scripts/home-motion.mjs <base> <storageState> <outDir> [cases...]
// cases: flash | entrance | tabs | typing | mobile | reduced (default: all). Env: PERF_COMPANY_ID.
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, STATE, OUT, ...wanted] = process.argv;
const COMPANY = process.env.PERF_COMPANY_ID ?? "";
const run = (name) => wanted.length === 0 || wanted.includes(name);
fs.mkdirSync(OUT, { recursive: true });
const report = {};
const errors = [];

// Logs, per frame, whether the top bar's centered search is visible (opacity > 0.05 and visibility visible).
const FLASH_PROBE = () => {
  window.__searchFrames = [];
  const t0 = performance.now();
  const tick = () => {
    const kbd = [...document.querySelectorAll("header kbd")].find((k) => k.textContent.includes("Ctrl+K"));
    const box = kbd?.closest("div");
    let shown = false;
    if (box) {
      const cs = getComputedStyle(box);
      shown = cs.visibility === "visible" && Number(cs.opacity) > 0.05 && box.getBoundingClientRect().width > 0;
    }
    window.__searchFrames.push([Math.round(performance.now() - t0), shown]);
    if (performance.now() - t0 < 15000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

async function context(browser, { width, height, mobile = false, dark = false, reduced = false, video = null }) {
  const ctx = await browser.newContext({
    storageState: STATE,
    viewport: { width, height },
    isMobile: mobile,
    hasTouch: mobile,
    locale: "es-MX",
    reducedMotion: reduced ? "reduce" : "no-preference",
    ...(video ? { recordVideo: { dir: video, size: { width, height } } } : {}),
  });
  await ctx.addInitScript(([id, isDark]) => {
    try {
      if (id) localStorage.setItem("runly-active-company", id);
      localStorage.setItem("runly-theme", JSON.stringify({ state: { isDark }, version: 0 }));
    } catch {}
  }, [COMPANY, dark]);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
  page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text().slice(0, 200)}`));
  return { ctx, page };
}

async function ready(page) {
  await page.locator("main h1, main [data-home-view]").first().waitFor({ timeout: 120000 });
}

async function saveVideo(ctx, page, name) {
  const video = page.video();
  await ctx.close();
  if (video) fs.renameSync(await video.path(), path.join(OUT, `${name}.webm`));
}

const browser = await chromium.launch();

if (run("flash")) {
  // Every context where the top bar search must hold one state from the first frame.
  const cases = [
    { name: "inicio", url: "/app/home?view=inicio", expect: "hidden-lg" },
    { name: "space", url: "/app/home?view=space", expect: "shown" },
    { name: "apps", url: "/app/home?view=apps", expect: "shown" },
    { name: "module", url: "/app/m/runly.notes", expect: "shown" },
  ];
  report.flash = [];
  for (const c of cases) {
    const { ctx, page } = await context(browser, { width: 1440, height: 900 });
    await page.addInitScript(FLASH_PROBE);
    await page.goto(`${BASE}${c.url}`, { waitUntil: "load" });
    if (c.name !== "module") await ready(page);
    await page.waitForTimeout(c.name === "module" ? 9000 : 3000);
    const frames = await page.evaluate(() => window.__searchFrames);
    const shownFrames = frames.filter(([, s]) => s).length;
    const firstHeader = frames.find(([, s]) => s)?.[0] ?? null;
    report.flash.push({ ...c, frames: frames.length, shownFrames, firstShownAt: firstHeader, ok: c.expect === "hidden-lg" ? shownFrames === 0 : true });
    // Reload from the same URL as well (reload path differs from first navigation in the SPA).
    await page.addInitScript(FLASH_PROBE);
    await page.reload({ waitUntil: "load" });
    if (c.name !== "module") await ready(page);
    await page.waitForTimeout(c.name === "module" ? 9000 : 3000);
    const again = await page.evaluate(() => window.__searchFrames);
    const shownAgain = again.filter(([, s]) => s).length;
    report.flash.push({ ...c, name: `${c.name}-reload`, frames: again.length, shownFrames: shownAgain, ok: c.expect === "hidden-lg" ? shownAgain === 0 : true });
    await ctx.close();
  }
  // No ?view=: the remembered view decides. Pick Inicio by its tab (saved after a 500 ms debounce), then reload bare.
  {
    const { ctx, page } = await context(browser, { width: 1440, height: 900 });
    await page.goto(`${BASE}/app/home?view=space`, { waitUntil: "load" });
    await ready(page);
    await page.getByRole("tab", { name: "Inicio" }).first().click();
    await page.waitForTimeout(2000);
    await page.addInitScript(FLASH_PROBE);
    await page.goto(`${BASE}/app/home`, { waitUntil: "load" });
    await ready(page);
    await page.waitForTimeout(3000);
    const frames = await page.evaluate(() => window.__searchFrames);
    const view = await page.locator("[data-home-view]").getAttribute("data-home-view", { timeout: 120000 });
    report.flash.push({ name: "inicio-remembered", view, frames: frames.length, shownFrames: frames.filter(([, s]) => s).length, ok: view === "inicio" && frames.every(([, s]) => !s) });
    await ctx.close();
  }
  // Navigating inside the app: module -> Inicio.
  const { ctx, page } = await context(browser, { width: 1440, height: 900 });
  await page.goto(`${BASE}/app/m/runly.notes`, { waitUntil: "load" });
  // The shell must have finished booting, or the logo click lands before the router is ready.
  await page.locator('header button[title="Inicio"]').waitFor({ timeout: 120000 });
  await page.waitForTimeout(8000);
  await page.evaluate(FLASH_PROBE);
  await page.locator('header button[title="Inicio"]').click();
  await page.waitForTimeout(2500);
  const nav = await page.evaluate(() => window.__searchFrames);
  const lastShown = [...nav].reverse().find(([, s]) => s)?.[0] ?? null;
  report.flash.push({ name: "module-to-inicio", frames: nav.length, shownFrames: nav.filter(([, s]) => s).length, lastShownAt: lastShown, ok: nav.at(-1)?.[1] === false });
  await ctx.close();
}

if (run("entrance")) {
  for (const dark of [false, true]) {
    const { ctx, page } = await context(browser, { width: 1440, height: 900, dark, video: OUT });
    await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
    await ready(page);
    await page.waitForTimeout(1500);
    await saveVideo(ctx, page, `entrance-1440-${dark ? "dark" : "light"}`);
  }
}

if (run("tabs")) {
  const { ctx, page } = await context(browser, { width: 1440, height: 900, video: OUT });
  await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
  await ready(page);
  await page.waitForTimeout(1200);
  const t = [];
  // Consecutive switches, including fast ones: the view must always end matching the last tab.
  for (const [tab, wait] of [["Mi espacio", 900], ["Aplicaciones", 900], ["Inicio", 900], ["Aplicaciones", 60], ["Mi espacio", 60], ["Inicio", 60], ["Aplicaciones", 900]]) {
    const start = Date.now();
    await page.getByRole("tab", { name: tab }).first().click();
    await page.waitForTimeout(wait);
    t.push({ tab, ms: Date.now() - start });
  }
  const finalView = await page.locator("[data-home-view]").getAttribute("data-home-view");
  const mountedViews = await page.locator("main section h1").count();
  report.tabs = { sequence: t, finalView, ok: finalView === "apps", sectionsMounted: mountedViews };
  await page.keyboard.press("Tab");
  await saveVideo(ctx, page, "tabs-1440");
}

if (run("typing")) {
  const { ctx, page } = await context(browser, { width: 1440, height: 900, video: OUT });
  await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
  await ready(page);
  await page.waitForTimeout(1200);
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox");
  // Fast typing: measure keystroke to input value latency and long tasks while typing.
  await page.evaluate(() => {
    window.__lt = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__lt.push(Math.round(e.duration)))).observe({ type: "longtask", buffered: false });
  });
  const start = Date.now();
  await input.pressSequentially("inventario cisco", { delay: 35 });
  const typedMs = Date.now() - start;
  await page.waitForTimeout(1800);
  const value = await input.inputValue();
  const longTasks = await page.evaluate(() => window.__lt);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, "typing-results.png") });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  report.typing = { typedMs, value, longTasks, ok: value === "inventario cisco" };
  await saveVideo(ctx, page, "typing-1440");
}

if (run("mobile")) {
  for (const width of [320, 390]) {
    const { ctx, page } = await context(browser, { width, height: 760, mobile: true, video: OUT });
    await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
    await ready(page);
    await page.waitForTimeout(1500);
    // Overlaps: floating chat bubble against the dock and the open panel, MirAI tab against content.
    const probe = async () =>
      page.evaluate(() => {
        const rect = (el) => (el ? el.getBoundingClientRect() : null);
        const bubble = document.querySelector('button[aria-label="Abrir chat"], button[aria-label="Cerrar chat"]');
        const bubbleBox = bubble?.parentElement;
        const visible = (el) => el && getComputedStyle(el).opacity !== "0" && getComputedStyle(el).visibility !== "hidden";
        const dock = document.querySelector("main .safe-bottom.sticky");
        const panel = document.querySelector('[role="listbox"]')?.parentElement;
        const tab = [...document.querySelectorAll('button[aria-label="Abrir MirAI"]')].find((b) => b.className.includes("fixed"));
        const hit = (a, b) => a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        return {
          bubbleVisible: Boolean(visible(bubbleBox)),
          bubbleOverDock: Boolean(visible(bubbleBox) && hit(rect(bubble), rect(dock))),
          bubbleOverPanel: Boolean(visible(bubbleBox) && hit(rect(bubble), rect(panel))),
          miraiTabShown: Boolean(tab),
        };
      });
    const rest = await probe();
    await page.getByRole("combobox").click();
    await page.waitForTimeout(600);
    const focused = await probe();
    await page.screenshot({ path: path.join(OUT, `mobile-${width}-focus.png`) });
    await page.keyboard.type("inv");
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(OUT, `mobile-${width}-results.png`) });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(600);
    const closed = await probe();
    await page.getByRole("tab", { name: "Mi espacio" }).click();
    await page.waitForTimeout(900);
    const space = await probe();
    report[`mobile${width}`] = { rest, focused, closed, space };
    await saveVideo(ctx, page, `mobile-${width}`);
  }
}

if (run("reduced")) {
  const { ctx, page } = await context(browser, { width: 1440, height: 900, reduced: true, video: OUT });
  await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
  await ready(page);
  // With reduced motion the greeting must not be translated at any sampled moment.
  const transforms = [];
  for (let i = 0; i < 10; i += 1) {
    transforms.push(await page.locator("main h1").first().evaluate((el) => getComputedStyle(el).transform));
    await page.waitForTimeout(30);
  }
  await page.getByRole("tab", { name: "Aplicaciones" }).click();
  await page.waitForTimeout(600);
  report.reduced = { greetingTransforms: [...new Set(transforms)], ok: transforms.every((t) => t === "none" || /matrix\(1, 0, 0, 1, 0, 0\)/.test(t)) };
  await saveVideo(ctx, page, "reduced-1440");
}

await browser.close();
report.errors = errors;
fs.writeFileSync(path.join(OUT, "motion-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 1).slice(0, 4000));
