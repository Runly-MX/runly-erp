// Functional checks of the Home in a real browser: fresh login, remembered view,
// theme switch, classic <-> new Home, company switch while a search runs, and
// logout with a pending search followed by a new login. Emulation only: no
// physical phone, no screen reader.
// Usage: node --env-file=.env docs/audits/home2/scripts/home-validate.mjs <base> <outDir>
// Env: E2E_USER_EMAIL / E2E_USER_PASSWORD (never printed), PERF_COMPANY_ID.
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, OUT] = process.argv;
const COMPANY = process.env.PERF_COMPANY_ID ?? "";
fs.mkdirSync(OUT, { recursive: true });
const checks = [];
const errors = [];
const check = (name, ok, detail = null) => checks.push({ name, ok: Boolean(ok), ...(detail != null ? { detail } : {}) });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "es-MX" });
await ctx.addInitScript((id) => {
  try {
    if (id && !localStorage.getItem("runly-active-company")) localStorage.setItem("runly-active-company", id);
  } catch {}
}, COMPANY);
const page = await ctx.newPage();
page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(`console: ${m.text().slice(0, 200)}`));
const home = () => page.locator("[data-home-view]");
const homeView = () => home().getAttribute("data-home-view", { timeout: 120000 });
const topSearchShown = () =>
  page.evaluate(() => {
    const kbd = [...document.querySelectorAll("header kbd")].find((k) => k.textContent.includes("Ctrl+K"));
    const box = kbd?.closest("div");
    return Boolean(box && getComputedStyle(box).visibility === "visible");
  });

async function login() {
  await page.locator("#identifier").waitFor({ timeout: 120000 });
  await page.locator("#identifier").fill(process.env.E2E_USER_EMAIL);
  await page.locator('input[type="password"]').fill(process.env.E2E_USER_PASSWORD);
  await page.locator('button[type="submit"]').click();
}

// 1. Fresh login lands on the new Home.
await page.goto(`${BASE}/app/`, { waitUntil: "load" });
await login();
await home().waitFor({ timeout: 120000 });
if ((await homeView()) !== "inicio") {
  await page.getByRole("tab", { name: "Inicio" }).first().click();
}
await page.waitForTimeout(1500);
check("login lands on the new Home", (await homeView()) === "inicio");

// 2. The last view is remembered across a full reload without ?view=.
await page.getByRole("tab", { name: "Mi espacio" }).first().click();
await page.waitForTimeout(1500);
await page.goto(`${BASE}/app/home`, { waitUntil: "load" });
await home().waitFor({ timeout: 120000 });
check("remembered view after reload", (await homeView()) === "space");
check("top bar search visible on Mi espacio", await topSearchShown());
await page.getByRole("tab", { name: "Inicio" }).first().click();
await page.waitForTimeout(1500);
check("top bar search hidden on Inicio", !(await topSearchShown()));

// 3. Theme switch keeps the Home state.
const darkBefore = await page.evaluate(() => document.documentElement.classList.contains("dark"));
await page.getByRole("button", { name: /Cambiar a modo (claro|oscuro)/ }).first().click();
await page.waitForTimeout(500);
const darkAfter = await page.evaluate(() => document.documentElement.classList.contains("dark"));
check("theme toggles with the Home open", darkBefore !== darkAfter && (await homeView()) === "inicio");
await page.screenshot({ path: path.join(OUT, "validate-theme.png") });
await page.getByRole("button", { name: /Cambiar a modo (claro|oscuro)/ }).first().click();

// 4. Classic <-> new Home, persisted.
// H3.1: the classic Home moved into the Home preferences menu.
await page.getByRole("button", { name: "Preferencias de Inicio" }).click();
await page.getByRole("menuitem", { name: "Usar Inicio clásico" }).click();
await page.getByRole("button", { name: /Nuevo Inicio/ }).waitFor({ timeout: 30000 });
check("classic Home shows its search in the top bar", await topSearchShown());
await page.waitForTimeout(1500);
await page.reload({ waitUntil: "load" });
await page.getByRole("button", { name: /Nuevo Inicio/ }).waitFor({ timeout: 120000 });
check("classic Home persists after reload", true);
await page.getByRole("button", { name: /Nuevo Inicio/ }).click();
await home().waitFor({ timeout: 30000 });
check("back to the new Home", (await homeView()) === "inicio");
await page.waitForTimeout(1500);

// 5. Company switch while a search is pending.
await page.getByRole("combobox").click();
await page.getByRole("combobox").fill("inv");
const companies = await (async () => {
  const trigger = page.locator('header button:has(svg.lucide-chevron-down)').first();
  await trigger.click().catch(() => {});
  await page.waitForTimeout(400);
  const items = page.getByRole("menuitem");
  const names = await items.allInnerTexts();
  return { items, names };
})();
// Item text carries the logo initials on their own line: keep the last line (the name).
const others = companies.names.map((n, i) => ({ n: n.trim().split(/\r?\n/).pop().trim(), i })).filter(({ n }) => n && !/Crear|Nueva empresa/i.test(n));
if (others.length > 1) {
  const current = await page.evaluate(() => localStorage.getItem("runly-active-company"));
  // Pick the first company that is not the active one (the active one carries a check icon).
  let target = null;
  let original = null;
  for (const { i, n } of others) {
    const hasCheck = await companies.items.nth(i).locator("svg.lucide-check").count();
    if (hasCheck) original = n;
    else if (target == null) target = i;
  }
  await companies.items.nth(target).click();
  await home().waitFor({ timeout: 120000 });
  await page.waitForTimeout(2500);
  const after = await page.evaluate(() => localStorage.getItem("runly-active-company"));
  const composerValue = await page.getByRole("combobox").inputValue().catch(() => "");
  check("company switch with a pending search", after !== current && composerValue === "", { composerValue });
  await page.screenshot({ path: path.join(OUT, "validate-company.png") });
  await page.locator('header button:has(svg.lucide-chevron-down)').first().click();
  await page.waitForTimeout(400);
  await page.getByRole("menuitem").filter({ hasText: original }).first().click();
  await page.waitForTimeout(2500);
  check("switched back to the original company", (await page.evaluate(() => localStorage.getItem("runly-active-company"))) === current);
} else {
  await page.keyboard.press("Escape");
  check("company switch with a pending search", null, "the test user belongs to one company: not verifiable here");
}

// 6. Logout with a search in flight, then a new login keeps the preferences.
await home().waitFor({ timeout: 120000 });
const viewAfterSwitch = await homeView();
check("view after switching companies back", true, viewAfterSwitch);
if (viewAfterSwitch !== "inicio") {
  await page.getByRole("tab", { name: "Inicio" }).first().click();
  await page.waitForTimeout(1500);
}
await page.getByRole("combobox").click();
await page.getByRole("combobox").fill("cisco");
await page.locator("header button").last().click();
await page.getByText("Cerrar sesión").click();
await page.locator("#identifier").waitFor({ timeout: 60000 });
await page.waitForTimeout(1500);
check("logout with a pending search reaches the login screen", true);
await login();
await home().waitFor({ timeout: 120000 });
check("new login returns to the remembered Inicio", (await homeView()) === "inicio");

await browser.close();
const report = { checks, errors };
fs.writeFileSync(path.join(OUT, "validate-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 1));
