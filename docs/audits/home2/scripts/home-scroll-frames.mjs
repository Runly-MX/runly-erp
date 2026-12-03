// Usage: node docs/audits/home2/scripts/home-scroll-frames.mjs <base> <storageState> <label>  (env PERF_COMPANY_ID)
// Scroll the mobile Apps view under 4x CPU throttle and record rAF frame gaps.
import { chromium } from "playwright";
const [, , BASE, STATE, LABEL] = process.argv;
const b = await chromium.launch();
const out = [];
for (const dark of [false, true]) {
  const ctx = await b.newContext({ storageState: STATE, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(([id, d]) => { localStorage.setItem("runly-active-company", id); localStorage.setItem("runly-theme", JSON.stringify({ state: { isDark: d }, version: 0 })); }, [process.env.PERF_COMPANY_ID, dark]);
  const p = await ctx.newPage();
  await p.goto(`${BASE}/app/home?view=apps`, { waitUntil: "load" });
  await p.locator("[data-home-view]").waitFor({ timeout: 120000 });
  await p.waitForTimeout(3000);
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const r = await p.evaluate(async () => {
    const m = document.querySelector("main");
    const gaps = []; let last = performance.now(); let y = 0;
    await new Promise((res) => {
      function f(t) { gaps.push(t - last); last = t; y += 14; m.scrollTop = y; if (y < 2400) requestAnimationFrame(f); else res(); }
      requestAnimationFrame(f);
    });
    gaps.shift(); gaps.sort((a, c) => a - c);
    const pct = (q) => Math.round(gaps[Math.floor(gaps.length * q)] * 10) / 10;
    return { frames: gaps.length, p50: pct(0.5), p95: pct(0.95), slow: gaps.filter((g) => g > 33.4).length };
  });
  out.push({ label: LABEL, dark, ...r });
  await ctx.close();
}
await b.close();
console.log(JSON.stringify(out));
