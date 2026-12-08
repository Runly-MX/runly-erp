// Layout regression test for SegmentedControl (docs/RUNLY_UI_ADAPTIVE_CONTROLS.md). Boots Vite with the desktop config
// on its own port (never the dev servers), mounts the /app/ui-lab gallery standalone and checks, per engine and width:
// no page overflow, no option outside its control or the viewport, no clipped label, no overlapping options, no orphan
// row (one row or one option per line), selection kept across resizes without onChange, and keyboard navigation.
// Usage: pnpm test:ui:adaptive [--engines=chromium,webkit,firefox] [--shots=<dir>]
import { createServer } from "vite";
import { chromium, firefox, webkit } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const ENGINES = { chromium, webkit, firefox };
const engines = (arg("engines") ?? "chromium,webkit,firefox").split(",");
const shots = arg("shots");
const WIDTHS = [280, 320, 360, 390, 430, 768, 1024, 1440];

const failures = [];
const fail = (msg) => { failures.push(msg); console.error(`  FAIL ${msg}`); };
const expect = (ok, msg) => (ok ? true : (fail(msg), false));

// Runs in the page: geometry of every gallery case.
function measure() {
  const out = { problems: [], cases: {} };
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) out.problems.push(`page overflows horizontally (${document.documentElement.scrollWidth} > ${vw})`);
  for (const host of document.querySelectorAll("[data-case]")) {
    const id = `${host.dataset.case}/${host.dataset.frame}`;
    const group = host.querySelector('[role="radiogroup"]');
    const g = group.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    if (g.right > h.right + 1 || g.left < h.left - 1) out.problems.push(`${id}: control wider than its container`);
    if (g.right > vw + 1 || g.left < -1) out.problems.push(`${id}: control outside the viewport`);
    if (group.scrollWidth > group.clientWidth + 1) out.problems.push(`${id}: control overflows`);
    const radios = [...group.querySelectorAll('[role="radio"]')];
    const rects = radios.map((r) => r.getBoundingClientRect());
    radios.forEach((r, i) => {
      const name = r.textContent.trim();
      if (r.scrollWidth > r.clientWidth + 1 || r.scrollHeight > r.clientHeight + 1) out.problems.push(`${id}: label "${name}" clipped`);
      if (rects[i].right > g.right + 1 || rects[i].left < g.left - 1) out.problems.push(`${id}: "${name}" outside the control`);
      if (parseFloat(getComputedStyle(r).fontSize) < 11) out.problems.push(`${id}: "${name}" font under 11px`);
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const hh = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 0.5 && hh > 0.5) out.problems.push(`${id}: "${name}" overlaps "${radios[j].textContent.trim()}"`);
      }
    });
    const rows = new Set(rects.map((r) => Math.round(r.top))).size;
    if (rows !== 1 && rows !== radios.length) out.problems.push(`${id}: ${rows} rows for ${radios.length} options (orphan row)`);
    out.cases[id] = { rows, n: radios.length, value: host.dataset.value, changes: Number(host.dataset.changes) };
  }
  return out;
}

async function check(page, label) {
  const { problems, cases } = await page.evaluate(measure);
  problems.forEach((p) => fail(`${label}: ${p}`));
  return cases;
}

const server = await createServer({
  configFile: resolve(desktop, "vite.config.js"),
  root: desktop,
  logLevel: "error",
  clearScreen: false,
  server: { port: 5391, strictPort: false, open: false, hmr: false },
});
await server.listen();
const url = `${server.resolvedUrls.local[0].replace(/\/$/, "")}/src/app/ui-lab/harness.html`;

try {
  for (const name of engines) {
    console.log(`\n${name}`);
    const browser = await ENGINES[name].launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url, { waitUntil: "load", timeout: 120_000 });
    await page.waitForSelector('[data-case="perfil"][data-frame="full"] [role="radio"]', { timeout: 120_000 });

    // Widths, portrait and landscape.
    for (const width of [...WIDTHS, 844]) {
      await page.setViewportSize({ width, height: width === 844 ? 390 : 900 });
      const cases = await check(page, `${name} ${width}px`);
      if (width === 280) expect(cases["modo/full"].rows === 1, `${name} 280px: Heredar/Propia/Desactivada should fit one row`);
      if (width === 390) {
        expect(cases["perfil/full"].rows === 4, `${name} 390px: perfil should stack (got ${cases["perfil/full"].rows} rows)`);
        expect(cases["empresas/full"].rows === 2, `${name} 390px: empresas should stack`);
      }
      if (width === 1440) {
        for (const id of ["perfil/full", "empresas/full", "seis/full", "ingles/full"]) expect(cases[id].rows === 1, `${name} 1440px: ${id} should share one row`);
        expect(cases["toolbar/toolbar"].rows === 1, `${name} 1440px: w-auto toolbar control should keep its natural single row`);
      }
      if (shots && [280, 390, 1024].includes(width)) {
        mkdirSync(shots, { recursive: true });
        await page.screenshot({ path: resolve(shots, `${name}-${width}.png`), fullPage: true });
        if (width === 390) for (const id of ["perfil", "empresas", "modo"]) {
          await page.locator("section", { has: page.locator(`[data-case="${id}"]`) }).screenshot({ path: resolve(shots, `${name}-390-${id}.png`) });
        }
      }
    }

    // Fine sweep: the switch point of every case falls somewhere in here, including the band where the estimate is low.
    for (let width = 280; width <= 1440; width += 6) {
      await page.setViewportSize({ width, height: 900 });
      await check(page, `${name} sweep ${width}px`);
    }

    // Larger text (root font 20px instead of 16px): thresholds are in em, so nothing may overflow.
    await page.evaluate(() => { document.documentElement.style.fontSize = "20px"; });
    for (const width of [320, 390, 768]) { await page.setViewportSize({ width, height: 900 }); await check(page, `${name} text 125% ${width}px`); }
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });

    // Dark theme.
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.setViewportSize({ width: 390, height: 900 });
    await check(page, `${name} dark 390px`);
    if (shots) await page.screenshot({ path: resolve(shots, `${name}-390-dark.png`), fullPage: true });
    await page.evaluate(() => document.documentElement.classList.remove("dark"));

    // Selection survives resizing and resizing never calls onChange.
    const perfil = page.locator('[data-case="perfil"][data-frame="full"]');
    await page.setViewportSize({ width: 1024, height: 900 });
    await perfil.getByRole("radio", { name: "Avanzado" }).click();
    for (const width of [280, 1440, 390, 768]) await page.setViewportSize({ width, height: 900 });
    expect(await perfil.getAttribute("data-value") === "Avanzado", `${name}: selection lost after resize`);
    expect(await perfil.getAttribute("data-changes") === "1", `${name}: resize fired onChange (${await perfil.getAttribute("data-changes")} changes)`);
    expect(await perfil.getByRole("radio", { name: "Avanzado" }).getAttribute("aria-checked") === "true", `${name}: aria-checked lost after resize`);

    // Keyboard: one tab stop, arrows/Home/End move and select, disabled options are skipped.
    const tres = page.locator('[data-case="tres"][data-frame="full"]');
    expect(await tres.locator('[role="radio"][tabindex="0"]').count() === 1, `${name}: radiogroup must have exactly one tab stop`);
    await tres.getByRole("radio", { name: "Día" }).focus();
    await page.keyboard.press("ArrowRight");
    expect(await tres.getAttribute("data-value") === "Semana", `${name}: ArrowRight should select Semana`);
    expect(await page.evaluate(() => document.activeElement?.textContent) === "Semana", `${name}: focus should follow ArrowRight`);
    await page.keyboard.press("End");
    expect(await tres.getAttribute("data-value") === "Mes", `${name}: End should select Mes`);
    await page.keyboard.press("Home");
    expect(await tres.getAttribute("data-value") === "Día", `${name}: Home should select Día`);
    const des = page.locator('[data-case="desactivada"][data-frame="full"]');
    await des.getByRole("radio", { name: "Mesas" }).click();
    await page.keyboard.press("ArrowRight");
    expect(await des.getAttribute("data-value") === "Mostrador", `${name}: ArrowRight should skip the disabled option`);

    errors.forEach((e) => fail(`${name}: page error ${e}`));
    if (!failures.some((f) => f.startsWith(name))) console.log("  ok");
    await browser.close();
  }
} finally {
  await server.close();
}

console.log(failures.length ? `\n${failures.length} failure(s)` : "\nall checks passed");
process.exit(failures.length ? 1 : 0);
