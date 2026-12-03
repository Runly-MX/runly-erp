// H3: identifiers (plates, serials, folios, emails) reach the existing providers
// through the shared engine. Records which result groups answer each identifier.
// Usage: node docs/audits/home2/scripts/home-identifiers.mjs <base> <storageState> <outDir> <id...>
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, STATE, OUT, ...IDS] = process.argv;
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ storageState: STATE, viewport: { width: 1440, height: 900 }, locale: "es-MX" });
await ctx.addInitScript((id) => { try { if (id) localStorage.setItem("runly-active-company", id); } catch {} }, process.env.PERF_COMPANY_ID ?? "");
const page = await ctx.newPage();
const requests = [];
page.on("request", (r) => /\/search\?/.test(r.url()) && requests.push(decodeURIComponent(r.url().split("?")[1])));
await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
const box = page.getByRole("combobox", { name: "Buscar o ir a cualquier parte de Runly" }).first();
await box.waitFor({ timeout: 120000 });
await page.waitForTimeout(2000);
const results = [];
for (const id of IDS) {
  requests.length = 0;
  await box.fill("");
  await box.pressSequentially(id, { delay: 40 });
  await page.waitForTimeout(3000);
  const groups = await page.getByRole("group").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  results.push({ id, groups, requests: [...requests] });
  await page.screenshot({ path: path.join(OUT, `identifier-${results.length}.png`) });
}
await browser.close();
fs.writeFileSync(path.join(OUT, "identifiers-report.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 1));
