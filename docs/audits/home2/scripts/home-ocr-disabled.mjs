// H3: with content search disabled for the company, the universal input asks
// /content/search, gets nothing and shows no document group or error; the
// general search is unaffected. Emulation only.
// Usage: node docs/audits/home2/scripts/home-ocr-disabled.mjs <base> <storageState> <outDir> <term>
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, STATE, OUT, TERM] = process.argv;
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ storageState: STATE, viewport: { width: 1440, height: 900 }, locale: "es-MX" });
await ctx.addInitScript((id) => { try { if (id) localStorage.setItem("runly-active-company", id); } catch {} }, process.env.PERF_COMPANY_ID ?? "");
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
const bodies = [];
page.on("response", async (r) => {
  if (/\/content\/search\?|\/search\?/.test(r.url())) bodies.push({ path: new URL(r.url()).pathname, status: r.status(), count: (await r.json().catch(() => null))?.data?.length ?? null });
});
await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
const box = page.getByRole("combobox", { name: "Buscar o ir a cualquier parte de Runly" }).first();
await box.waitFor({ timeout: 120000 });
await page.waitForTimeout(2000);
await box.click();
await box.pressSequentially(TERM, { delay: 40 });
await page.waitForTimeout(3500);
const groups = await page.getByRole("group").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
const content = bodies.filter((b) => b.path.endsWith("/content/search"));
const checks = [
  { name: "content search asked and answered empty", ok: content.length > 0 && content.every((b) => b.status === 200 && b.count === 0), detail: content },
  { name: "no document group and no error state", ok: !groups.includes("En el contenido de documentos") && (await page.getByText("No se pudo buscar").count()) === 0, detail: groups },
  { name: "general search still answered", ok: bodies.some((b) => b.path.endsWith("/search") && b.status === 200) },
];
await page.screenshot({ path: path.join(OUT, "ocr-disabled.png") });
await browser.close();
const report = { checks, errors };
fs.writeFileSync(path.join(OUT, "ocr-disabled-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 1));
