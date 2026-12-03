// H5 checks: Runly Pulse cards under the Inicio shortcuts. Request budget (which
// endpoints, when), real cards from the test company, arrows/swipe/buttons, dismissal
// for the session, opening a card, the empty case (no section, no gap) and phones.
// Usage: node docs/audits/home2/scripts/home-pulse.mjs <base> <storageState> <outDir>  (env PERF_COMPANY_ID)
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const [, , BASE, STATE, OUT] = process.argv;
const COMPANY = process.env.PERF_COMPANY_ID ?? "";
fs.mkdirSync(OUT, { recursive: true });
const checks = [];
const errors = [];
const check = (name, ok, detail) => { checks.push({ name, ok: Boolean(ok), ...(detail !== undefined ? { detail } : {}) }); console.log(`${ok ? "PASS" : "FAIL"} ${name}`); };
const PULSE_API = /\/(notifications\/summary|calendar\/events|projects\/[^?]*my-tasks|automation-approvals\/mine)/;
const AI = (m, u) => m === "POST" && (/\/chat\/conversations\/[^/]+\/messages$/.test(u) || /\/chat\/mirai\/(panel|tts|threads)/.test(u));

const browser = await chromium.launch();
async function open({ width = 1440, height = 900, mobile = false, dark = false, empty = false, reducedMotion = "no-preference" } = {}) {
  const ctx = await browser.newContext({ storageState: STATE, viewport: { width, height }, isMobile: mobile, hasTouch: mobile, locale: "es-MX", reducedMotion });
  await ctx.addInitScript(([id, d]) => {
    if (id) localStorage.setItem("runly-active-company", id);
    localStorage.setItem("runly-theme", JSON.stringify({ state: { isDark: d }, version: 0 }));
  }, [COMPANY, dark]);
  // When the Home view first exists in the DOM (page clock), to place requests against it.
  await ctx.addInitScript(() => {
    new MutationObserver((_m, obs) => {
      if (document.querySelector("[data-home-view]")) { window.__homeAt = Date.now(); obs.disconnect(); }
    }).observe(document, { childList: true, subtree: true });
  });
  if (empty) {
    // A person with nothing pending: every Pulse source answers "nothing".
    await ctx.route(/\/notifications\/summary/, (r) => r.fulfill({ json: { unreadCount: 0, unreadByCategory: { messages: 0, general: 0 } } }));
    await ctx.route(/\/calendar\/events/, (r) => r.fulfill({ json: { data: [] } }));
    await ctx.route(/my-tasks/, (r) => r.fulfill({ json: { data: { items: [], total: 0, overdue: 0 } } }));
    await ctx.route(/automation-approvals\/mine/, (r) => r.fulfill({ json: { data: [] } }));
  }
  const page = await ctx.newPage();
  const log = [];
  let t0 = 0;
  page.on("request", (r) => log.push({ m: r.method(), u: r.url().split("?")[0], at: Date.now(), t: Date.now() - t0 }));
  page.on("pageerror", (e) => errors.push(String(e.message).slice(0, 200)));
  t0 = Date.now();
  await page.goto(`${BASE}/app/home?view=inicio`, { waitUntil: "load" });
  await page.locator("[data-home-view]").waitFor({ timeout: 120000 });
  await page.waitForTimeout(4000);
  const homeAt = await page.evaluate(() => window.__homeAt ?? 0);
  return { ctx, page, log, homeAt };
}
const pulse = (page) => page.getByRole("region", { name: "Pulse: lo importante ahora" });
const current = async (page) => (await pulse(page).getByRole("group").first().getAttribute("aria-label")) ?? "";

// ---- 1. Desktop: budget, cards, navigation ------------------------------
{
  const { ctx, page, log, homeAt } = await open();
  const pulseReqs = log.filter((x) => PULSE_API.test(x.u));
  const byEndpoint = {};
  for (const x of pulseReqs) {
    const k = x.u.replace(/^https?:\/\/[^/]+/, "").replace(/[0-9a-f-]{36}/g, ":id");
    byEndpoint[k] = (byEndpoint[k] ?? 0) + 1;
  }
  check("Pulse sources: at most one request per endpoint", Object.values(byEndpoint).every((n) => n <= 1), byEndpoint);
  const deferred = pulseReqs.filter((x) => !/notifications\/summary/.test(x.u));
  const early = deferred.filter((x) => x.at < homeAt);
  check("agenda/tasks/approvals wait until the Home is on screen", homeAt > 0 && early.length === 0, { afterHomeMs: deferred.map((x) => x.at - homeAt) });
  check("no AI requests", log.filter((x) => AI(x.m, x.u)).length === 0);
  const section = pulse(page);
  const shown = await section.count();
  check("Pulse shows cards from real data", shown === 1);
  if (shown) {
    await page.screenshot({ path: path.join(OUT, "pulse-1440-light.png") });
    const first = await current(page);
    const total = Number(first.match(/de (\d+)/)?.[1] ?? 1);
    check("cards say why they are there", (await section.locator("text=/./").count()) > 0 && first.length > 0, first);
    if (total > 1) {
      await section.getByRole("button", { name: "Tarjeta siguiente" }).focus();
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(500);
      const afterKey = await current(page);
      check("ArrowRight moves to the next card", afterKey !== first && /^2 de/.test(afterKey), afterKey);
      await section.getByRole("button", { name: "Tarjeta anterior" }).click();
      await page.waitForTimeout(500);
      check("the previous button goes back", (await current(page)) === first);
      // Mouse drag stands in for a swipe.
      const box = await section.getByRole("group").first().boundingBox();
      await page.mouse.move(box.x + box.width * 0.7, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(600);
      check("swiping left changes the card", /^2 de/.test(await current(page)), await current(page));
      await section.getByRole("button", { name: "Tarjeta anterior" }).click();
      await page.waitForTimeout(400);
    } else {
      check("a single card has no carousel controls", (await section.getByRole("button", { name: "Tarjeta siguiente" }).count()) === 0);
    }
    const title = first.replace(/^\d+ de \d+: /, "");
    await section.getByRole("button", { name: `Descartar: ${title}` }).click();
    await page.waitForTimeout(500);
    const remaining = await pulse(page).count() ? await current(page) : "";
    check("dismiss removes that card", !remaining.endsWith(`: ${title}`), remaining || "(section gone)");
    await page.reload({ waitUntil: "load" });
    await page.locator("[data-home-view]").waitFor({ timeout: 120000 });
    await page.waitForTimeout(4000);
    const afterReload = await pulse(page).count() ? await current(page) : "";
    check("dismissal holds for the session (reload)", !afterReload.endsWith(`: ${title}`), afterReload || "(section gone)");
    await page.evaluate(() => sessionStorage.removeItem("runly.pulse.dismissed"));
    await page.reload({ waitUntil: "load" });
    await page.locator("[data-home-view]").waitFor({ timeout: 120000 });
    await page.waitForTimeout(4000);
    const target = pulse(page).getByRole("group").first().getByRole("button").first();
    const before = page.url();
    await target.click();
    await page.waitForTimeout(1500);
    check("opening a card navigates to its resource", page.url() !== before, page.url().replace(/^https?:\/\/[^/]+/, ""));
  }
  await ctx.close();
}

// ---- 2. Empty: nothing pending -> no section, no gap --------------------
{
  const { ctx, page } = await open({ empty: true });
  check("nothing pending: no Pulse section at all", (await pulse(page).count()) === 0);
  await page.screenshot({ path: path.join(OUT, "pulse-empty-1440.png") });
  await ctx.close();
}

// ---- 3. Phones and reduced motion -----------------------------------------
for (const [width, dark] of [[390, false], [390, true], [320, false]]) {
  const { ctx, page } = await open({ width, height: width <= 360 ? 640 : 844, mobile: true, dark });
  const shown = await pulse(page).count();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  await page.screenshot({ path: path.join(OUT, `pulse-${width}-${dark ? "dark" : "light"}.png`) });
  check(`phone ${width} ${dark ? "dark" : "light"}: Pulse fits without overflow`, shown === 1 && !overflow);
  if (width === 390 && !dark && shown && (await pulse(page).getByRole("button", { name: "Tarjeta siguiente" }).count())) {
    // A real touch swipe (CDP touch events), the way a phone drives it.
    const box = await pulse(page).getByRole("group").first().boundingBox();
    const y = box.y + box.height / 2;
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width * 0.75, y }] });
    for (let k = 1; k <= 10; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: box.x + box.width * (0.75 - 0.06 * k), y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(800);
    check("phone: a touch swipe changes the card (and does not open it)", /^2 de/.test(await current(page)) && /\/app\/home/.test(page.url()), await current(page));
  }
  await ctx.close();
}
{
  const { ctx, page } = await open({ reducedMotion: "reduce" });
  const section = pulse(page);
  if ((await section.count()) && (await section.getByRole("button", { name: "Tarjeta siguiente" }).count())) {
    await section.getByRole("button", { name: "Tarjeta siguiente" }).click();
    await page.waitForTimeout(400);
    check("reduced motion: changing cards still works", /^2 de/.test(await current(page)));
  } else {
    check("reduced motion: Pulse renders", (await section.count()) === 1);
  }
  await ctx.close();
}
await browser.close();
const report = { checks, passed: checks.filter((c) => c.ok).length, total: checks.length, errors };
fs.writeFileSync(path.join(OUT, "pulse-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: report.passed, total: report.total, errors }));
