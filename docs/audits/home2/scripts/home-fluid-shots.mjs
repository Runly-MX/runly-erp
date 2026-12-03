// Before/after captures of the Home for H3.1: Inicio at rest, Inicio scrolled to
// the dock (content behind the glass), Aplicaciones scrolled (long content under
// the dock) and the composer open, at every width in light and dark. Emulation only.
// Usage: node docs/audits/home2/scripts/home-fluid-shots.mjs <base> <storageState> <outDir> [widths...]
// Env: PERF_COMPANY_ID.
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, STATE, OUT, ...W] = process.argv;
const widths = (W.length ? W : ["320", "360", "390", "430", "768", "1024", "1440", "1920"]).map(Number);
fs.mkdirSync(OUT, { recursive: true });
const errors = [];
const overflow = [];
const browser = await chromium.launch();

for (const dark of [false, true]) {
  for (const width of widths) {
    const mobile = width < 768;
    const height = mobile ? (width <= 360 ? 640 : 844) : width < 1440 ? 900 : 1000;
    const ctx = await browser.newContext({ storageState: STATE, viewport: { width, height }, isMobile: mobile, hasTouch: mobile, locale: "es-MX" });
    await ctx.addInitScript(([id, isDark]) => {
      try {
        if (id) localStorage.setItem("runly-active-company", id);
        localStorage.setItem("runly-theme", JSON.stringify({ state: { isDark }, version: 0 }));
      } catch {}
    }, [process.env.PERF_COMPANY_ID ?? "", dark]);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${width}${dark ? "d" : ""}: ${String(e.message).slice(0, 160)}`));
    const tag = `${width}-${dark ? "dark" : "light"}`;
    const shot = (name) => page.screenshot({ path: path.join(OUT, `${name}-${tag}.png`) });
    const scrollMain = (to) => page.evaluate((t) => { const m = document.querySelector("main"); if (m) m.scrollTop = t === "end" ? m.scrollHeight : t; }, to);

    await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
    await page.locator("[data-home-view]").waitFor({ timeout: 120000 });
    await page.waitForTimeout(2500);
    await shot("inicio");
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) overflow.push(`inicio ${tag}`);
    if (mobile) {
      await scrollMain("end");
      await page.waitForTimeout(400);
      await shot("inicio-end");
    }
    const box = page.getByRole("combobox", { name: /Buscar|Busca/ }).first();
    if (await box.count()) {
      await box.click();
      await box.pressSequentially("inv", { delay: 30 });
      await page.waitForTimeout(1500);
      await shot("composer-open");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
    }
    await page.goto(`${BASE}/app/home?view=apps`, { waitUntil: "load" });
    await page.locator("[data-home-view]").waitFor({ timeout: 120000 });
    await page.waitForTimeout(2000);
    await scrollMain(mobile ? 420 : 0);
    await page.waitForTimeout(400);
    await shot("apps");
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)) overflow.push(`apps ${tag}`);
    await ctx.close();
  }
}
await browser.close();
const report = { overflow, errors };
fs.writeFileSync(path.join(OUT, "shots-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report));
