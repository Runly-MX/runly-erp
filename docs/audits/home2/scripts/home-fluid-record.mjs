// Short H3.1 recording (390 px, dark): content scrolling under the dock glass, view
// switches with the travelling lens, and the composer opening with progressive results.
// Usage: node docs/audits/home2/scripts/home-fluid-record.mjs <base> <storageState> <outDir>  (env PERF_COMPANY_ID)
import { chromium } from "playwright";
import fs from "node:fs";

const [, , BASE, STATE, OUT] = process.argv;
fs.mkdirSync(OUT, { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({
  storageState: STATE, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "es-MX",
  recordVideo: { dir: OUT, size: { width: 390, height: 844 } },
});
await ctx.addInitScript((id) => {
  localStorage.setItem("runly-active-company", id);
  localStorage.setItem("runly-theme", JSON.stringify({ state: { isDark: true }, version: 0 }));
}, process.env.PERF_COMPANY_ID ?? "");
const p = await ctx.newPage();
await p.goto(`${BASE}/app/home?view=apps`, { waitUntil: "load" });
await p.locator("[data-home-view]").waitFor({ timeout: 120000 });
await p.waitForTimeout(2500);
for (let y = 0; y <= 1400; y += 20) {
  await p.evaluate((t) => { document.querySelector("main").scrollTop = t; }, y);
  await p.waitForTimeout(16);
}
await p.waitForTimeout(500);
for (const name of ["Mi espacio", "Inicio"]) {
  await p.getByRole("tab", { name }).click();
  await p.waitForTimeout(1200);
}
const box = p.getByRole("combobox", { name: /Buscar/ }).first();
await box.click();
await p.waitForTimeout(500);
await box.pressSequentially("inventario", { delay: 120 });
await p.waitForTimeout(1500);
await p.keyboard.press("Escape");
await p.keyboard.press("Escape");
await p.waitForTimeout(600);
await ctx.close();
await b.close();
console.log(fs.readdirSync(OUT).filter((f) => f.endsWith(".webm")).join("\n"));
