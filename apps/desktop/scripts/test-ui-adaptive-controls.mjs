// Layout and behavior regression test for SegmentedControl (docs/RUNLY_UI_ADAPTIVE_CONTROLS.md). Boots Vite with the
// desktop config on its own port (never the dev servers), mounts the /app/ui-lab gallery standalone and checks, per
// engine and width: no page overflow, nothing outside its container or the viewport, no clipped label, no overlap, no
// orphan row; that "auto" collapses to a dropdown only when the row does not fit; the menu (pointer, touch, keyboard,
// Escape, disabled items, descriptions); value, onChange count and focus across presentation switches; forms.
// Usage: pnpm test:ui:adaptive [--engines=chromium,webkit,firefox] [--shots=<dir>] [--metrics-only]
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
const metricsOnly = process.argv.includes("--metrics-only"); // older component versions: density numbers only
const WIDTHS = [280, 320, 360, 390, 430, 768, 1024, 1440];

const failures = [];
const fail = (msg) => { failures.push(msg); console.error(`  FAIL ${msg}`); };
const expect = (ok, msg) => (ok ? true : (fail(msg), false));

// Runs in the page: geometry of every gallery case.
function measure() {
  const out = { problems: [], cases: {} };
  const vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw + 1) out.problems.push(`page overflows horizontally (${document.documentElement.scrollWidth} > ${vw})`);
  const inside = (r, box) => r.right <= box.right + 1 && r.left >= box.left - 1;
  for (const host of document.querySelectorAll("[data-case]")) {
    const id = `${host.dataset.case}/${host.dataset.frame}`;
    const root = host.querySelector("[data-presentation]");
    const presentation = root?.dataset.presentation ?? "segmented";
    const h = host.getBoundingClientRect();
    const control = host.querySelector('[role="radiogroup"], [aria-haspopup="menu"]');
    const c = control.getBoundingClientRect();
    const info = { presentation, value: host.dataset.value, changes: Number(host.dataset.changes), height: Math.round(c.height), rows: 1, n: 0 };
    out.cases[id] = info;
    if (!inside(c, h)) out.problems.push(`${id}: control wider than its container`);
    if (c.right > vw + 1 || c.left < -1) out.problems.push(`${id}: control outside the viewport`);
    if (presentation === "dropdown") {
      if (control.scrollWidth > control.clientWidth + 1) out.problems.push(`${id}: dropdown trigger overflows`);
      if (parseFloat(getComputedStyle(control).fontSize) < 11) out.problems.push(`${id}: trigger font under 11px`);
      continue;
    }
    const scroll = getComputedStyle(control).overflowX === "auto";
    if (!scroll && control.scrollWidth > control.clientWidth + 1) out.problems.push(`${id}: control overflows`);
    const radios = [...control.querySelectorAll('[role="radio"]')];
    const rects = radios.map((r) => r.getBoundingClientRect());
    info.n = radios.length;
    radios.forEach((r, i) => {
      const name = r.textContent.trim();
      if (r.scrollWidth > r.clientWidth + 1 || r.scrollHeight > r.clientHeight + 1) out.problems.push(`${id}: label "${name}" clipped`);
      if (!scroll && !inside(rects[i], c)) out.problems.push(`${id}: "${name}" outside the control`);
      if (parseFloat(getComputedStyle(r).fontSize) < 11) out.problems.push(`${id}: "${name}" font under 11px`);
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const hh = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 0.5 && hh > 0.5) out.problems.push(`${id}: "${name}" overlaps "${radios[j].textContent.trim()}"`);
      }
    });
    // A row that does not overflow must span its control (options bunched on the left read as broken).
    if (presentation === "segmented" && rects.length && control.scrollWidth <= control.clientWidth + 1 && rects.at(-1).right < c.right - 8) {
      out.problems.push(`${id}: options do not fill the control (${Math.round(c.right - rects.at(-1).right)}px empty)`);
    }
    info.rows = new Set(rects.map((r) => Math.round(r.top))).size;
    if (info.rows !== 1 && info.rows !== radios.length) out.problems.push(`${id}: ${info.rows} rows for ${radios.length} options (orphan row)`);
    if (presentation === "segmented" && info.rows !== 1 && radios.length > 1) out.problems.push(`${id}: segmented control on ${info.rows} rows`);
  }
  return out;
}

async function check(page, label) {
  const { problems, cases } = await page.evaluate(measure);
  if (!metricsOnly) problems.forEach((p) => fail(`${label}: ${p}`));
  return { cases, problems };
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
const caseSel = (id, frame = "full") => `[data-case="${id}"][data-frame="${frame}"]`;
// ResizeObserver callbacks may land a few frames after a resize or a text-size change (WebKit): wait until every
// control keeps its presentation for 3 consecutive frames (at most 20 frames; an oscillating control never settles
// and fails the checks that follow).
const settle = (page) => page.evaluate(() => new Promise((done) => {
  const snap = () => [...document.querySelectorAll("[data-presentation]")].map((e) => e.dataset.presentation).join();
  let last = snap(), stable = 0, frames = 0;
  const tick = () => {
    const now = snap();
    stable = now === last ? stable + 1 : 0;
    last = now;
    if (stable >= 3 || ++frames >= 20) done(); else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}));
const resize = async (page, size) => { await page.setViewportSize(size); await settle(page); };

try {
  for (const name of engines) {
    console.log(`\n${name}`);
    const browser = await ENGINES[name].launch();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url, { waitUntil: "load", timeout: 120_000 });
    await page.waitForSelector(`${caseSel("perfil")} [role="radiogroup"], ${caseSel("perfil")} [aria-haspopup="menu"]`, { timeout: 120_000 });

    // Density: closed height of the MirAI controls and total page height at an iPhone width.
    await resize(page, { width: 390, height: 844 });
    const { cases: phone, problems: phoneProblems } = await check(page, `${name} 390px`);
    // Heights: the gallery column (its scroll length) and the sections of the MirAI cases (3 frames each).
    const heights = await page.evaluate(() => {
      const h = (el) => Math.round(el?.getBoundingClientRect().height ?? 0);
      const section = (id) => h(document.querySelector(`[data-case="${id}"]`)?.closest("section"));
      return { main: h(document.querySelector("main")), perfil: section("perfil"), largas: section("largas"), modo: section("modo") };
    });
    console.log(`  density 390px: closed control perfil ${phone["perfil/full"].height}px (${phone["perfil/full"].presentation}), largas ${phone["largas/full"].height}px (${phone["largas/full"].presentation}), empresas ${phone["empresas/full"].height}px, modo ${phone["modo/full"].height}px; sections perfil ${heights.perfil}px, largas ${heights.largas}px, modo ${heights.modo}px; gallery ${heights.main}px; problems ${phoneProblems.length}`);
    if (metricsOnly) { await browser.close(); continue; }

    // Widths, portrait and landscape, with the expected presentation of the reference cases.
    for (const width of [...WIDTHS, 844]) {
      await resize(page, { width, height: width === 844 ? 390 : 900 });
      const { cases } = await check(page, `${name} ${width}px`);
      // Heredar/Propia/Desactivada: compact only where its natural row does not fit (about 240px of control).
      if (width === 280) expect(cases["modo/full"].presentation === "dropdown", `${name} 280px: Heredar/Propia/Desactivada should be compact`);
      if (width === 360) expect(cases["modo/full"].presentation === "segmented", `${name} 360px: Heredar/Propia/Desactivada should be segmented`);
      if (width === 390) {
        for (const id of ["perfil/full", "largas/full"]) expect(cases[id].presentation === "dropdown", `${name} 390px: ${id} should collapse to a dropdown (got ${cases[id].presentation})`);
        expect(cases["navegacion/full"].presentation === "segmented", `${name} 390px: navigation must keep its options visible`);
        expect(cases["perfil-stack/presentation"].presentation === "stack", `${name}: layout="stack" is explicit`);
      }
      if (width === 1440) {
        for (const id of ["perfil/full", "empresas/full", "largas/full", "seis/full", "ingles/full", "toolbar/toolbar", "toolbar-auto/toolbar"]) {
          expect(cases[id].presentation === "segmented" && cases[id].rows === 1, `${name} 1440px: ${id} should be one segmented row (got ${cases[id].presentation}, ${cases[id].rows} rows)`);
        }
      }
      if (shots && [280, 390, 1024].includes(width)) {
        mkdirSync(shots, { recursive: true });
        await page.screenshot({ path: resolve(shots, `${name}-${width}.png`), fullPage: true });
      }
    }

    // Fine sweep: every switch point falls in here.
    for (let width = 280; width <= 1440; width += 6) {
      await resize(page, { width, height: 900 });
      await check(page, `${name} sweep ${width}px`);
    }

    // Larger text (root font 20px instead of 16px).
    await page.evaluate(() => { document.documentElement.style.fontSize = "20px"; });
    await settle(page);
    for (const width of [320, 390, 768]) { await resize(page, { width, height: 900 }); await check(page, `${name} text 125% ${width}px`); }
    await page.evaluate(() => { document.documentElement.style.fontSize = ""; });

    // Selected option vs its track: WCAG contrast of the fills (selected composited over the track). The subtle
    // variant also has a ring, a shadow and semibold text; the fill floor guards the regression where the selected
    // option disappeared in dark mode (card darker than the track).
    const selectedContrast = () => page.evaluate(() => {
      // rgb()/rgba() in 0-255, or color(srgb r g b / a) in 0-1 (WebKit and Firefox for translucent colors)
      const rgba = (c) => {
        const n = (c.match(/[\d.]+/g) ?? []).map(Number);
        return c.startsWith("color(") ? [n[0] * 255, n[1] * 255, n[2] * 255, n[3] ?? 1] : n;
      };
      const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const out = {};
      for (const id of ["tres", "modo"]) {
        const group = document.querySelector(`[data-case="${id}"][data-frame="full"] [role="radiogroup"]`);
        const [tr, tg, tb] = rgba(getComputedStyle(group).backgroundColor);
        const [r, g, b, a = 1] = rgba(getComputedStyle(group.querySelector('[aria-checked="true"]')).backgroundColor);
        const sel = [r * a + tr * (1 - a), g * a + tg * (1 - a), b * a + tb * (1 - a)];
        const [l1, l2] = [lum(sel), lum([tr, tg, tb])].sort((x, y) => y - x);
        out[id] = Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
      }
      return out;
    });
    await resize(page, { width: 1024, height: 900 });
    const light = await selectedContrast();
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await page.waitForTimeout(400); // let transition-colors (150ms) finish before reading the colors
    const dark = await selectedContrast();
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    console.log(`  selected/track contrast: solid ${light.tres} light / ${dark.tres} dark; subtle ${light.modo} light / ${dark.modo} dark`);
    expect(light.tres >= 2 && dark.tres >= 2, `${name}: solid selected option contrast too low (${light.tres} / ${dark.tres})`);
    expect(light.modo >= 1.15 && dark.modo >= 1.7, `${name}: subtle selected option contrast too low (${light.modo} / ${dark.modo})`);

    // Dark theme.
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await resize(page, { width: 390, height: 900 });
    await check(page, `${name} dark 390px`);
    if (shots) {
      await page.screenshot({ path: resolve(shots, `${name}-390-dark.png`), fullPage: true });
      await page.locator(caseSel("perfil")).getByRole("button").click();
      await page.waitForSelector('[role="menu"]');
      await page.screenshot({ path: resolve(shots, `${name}-390-dark-menu.png`) });
      await page.keyboard.press("Escape");
    }
    await page.evaluate(() => document.documentElement.classList.remove("dark"));
    if (shots) for (const id of ["perfil", "empresas", "modo"]) {
      await page.locator("section", { has: page.locator(caseSel(id)) }).screenshot({ path: resolve(shots, `${name}-390-${id}.png`) });
    }

    // Dropdown by touch: tap opens the menu with every option and its description, tap selects and closes.
    await resize(page, { width: 390, height: 844 });
    const perfil = page.locator(caseSel("perfil"));
    const trigger = perfil.getByRole("button");
    expect(await perfil.locator("p").first().textContent() === "Groq u Ollama primero; el Gateway solo cuando ellos no pueden hacer la tarea.", `${name}: selected description shown under the dropdown`);
    await trigger.tap();
    const menu = page.getByRole("menu");
    await menu.waitFor();
    expect(await menu.getByRole("menuitemradio").count() === 4, `${name}: menu lists the 4 profiles`);
    expect((await menu.textContent()).includes("Eliges proveedor y modelo"), `${name}: menu shows descriptions`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), `${name}: open menu causes horizontal scroll`);
    await menu.getByRole("menuitemradio", { name: /^Avanzado/ }).tap();
    await menu.waitFor({ state: "detached" });
    expect(await perfil.getAttribute("data-value") === "Avanzado" && await perfil.getAttribute("data-changes") === "1", `${name}: tap selection (value ${await perfil.getAttribute("data-value")}, ${await perfil.getAttribute("data-changes")} changes)`);
    expect((await trigger.textContent()).includes("Avanzado"), `${name}: trigger shows the selected value`);

    // Dropdown by keyboard: Enter opens, arrows move, Enter selects; Escape closes without a change and returns focus.
    await trigger.focus();
    await page.keyboard.press("Enter");
    await menu.waitFor();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await menu.waitFor({ state: "detached" });
    const afterKeys = await perfil.getAttribute("data-value");
    expect(afterKeys !== "Avanzado" && await perfil.getAttribute("data-changes") === "2", `${name}: keyboard selection in the menu (value ${afterKeys})`);
    await trigger.focus();
    await page.keyboard.press("ArrowDown");
    await menu.waitFor();
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    expect(await perfil.getAttribute("data-changes") === "2", `${name}: Escape must not change the value`);
    const focusBack = await page.waitForFunction(() => document.activeElement?.getAttribute("aria-haspopup") === "menu", null, { timeout: 3000 }).then(() => true, () => false);
    expect(focusBack, `${name}: focus returns to the trigger after Escape`);

    // Disabled menu item cannot be chosen.
    const des = page.locator(caseSel("menu-desactivada"));
    await des.getByRole("button").click();
    await menu.waitFor();
    expect(await menu.getByRole("menuitemradio", { name: /Delivery/ }).getAttribute("aria-disabled") === "true", `${name}: disabled option marked aria-disabled`);
    await menu.getByRole("menuitemradio", { name: /Delivery/ }).click({ force: true });
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" }); // its close animation returns focus to its own trigger
    expect(await des.getAttribute("data-value") === "Mostrador", `${name}: disabled option was selected`);

    // Switching presentation keeps value, onChange count and focus.
    await trigger.focus();
    const before = { value: await perfil.getAttribute("data-value"), changes: await perfil.getAttribute("data-changes") };
    for (const width of [1440, 390, 1024]) await resize(page, { width, height: 900 });
    expect(await perfil.getAttribute("data-presentation") === null, "gallery host must not carry the root attribute");
    expect(await perfil.locator("[data-presentation]").getAttribute("data-presentation") === "segmented", `${name} 1024px: perfil should be segmented`);
    expect(await perfil.getAttribute("data-value") === before.value && await perfil.getAttribute("data-changes") === before.changes, `${name}: switching presentation changed the value or called onChange`);
    expect(await perfil.getByRole("radio", { name: before.value }).getAttribute("aria-checked") === "true", `${name}: checked option lost after switching`);
    const focusFollowed = await page.waitForFunction(() => document.activeElement?.getAttribute("aria-checked") === "true", null, { timeout: 3000 }).then(() => true, () => false);
    const focusedNow = await page.evaluate(() => `${document.activeElement?.tagName} ${document.activeElement?.getAttribute("role") ?? ""} "${document.activeElement?.textContent?.slice(0, 24)}"`);
    expect(focusFollowed, `${name}: focus moves to the checked option when the dropdown becomes segmented (focus on ${focusedNow})`);

    // Segmented keyboard: one tab stop, arrows/Home/End select, disabled options skipped.
    const tres = page.locator(caseSel("tres"));
    expect(await tres.locator('[role="radio"][tabindex="0"]').count() === 1, `${name}: radiogroup must have exactly one tab stop`);
    await tres.getByRole("radio", { name: "Día" }).focus();
    await page.keyboard.press("ArrowRight");
    expect(await tres.getAttribute("data-value") === "Semana", `${name}: ArrowRight should select Semana`);
    expect(await page.evaluate(() => document.activeElement?.textContent) === "Semana", `${name}: focus should follow ArrowRight`);
    await page.keyboard.press("End");
    expect(await tres.getAttribute("data-value") === "Mes", `${name}: End should select Mes`);
    await page.keyboard.press("Home");
    expect(await tres.getAttribute("data-value") === "Día", `${name}: Home should select Día`);
    const desSeg = page.locator(caseSel("desactivada"));
    await desSeg.getByRole("radio", { name: "Mesas" }).click();
    await page.keyboard.press("ArrowRight");
    expect(await desSeg.getAttribute("data-value") === "Mostrador", `${name}: ArrowRight should skip the disabled option`);

    // Forms: selecting in either presentation, and Enter on the trigger, never submit.
    const form = page.locator('[data-case="formulario"]');
    await resize(page, { width: 1024, height: 900 });
    await form.getByRole("radio", { name: "Avanzado" }).click();
    await resize(page, { width: 390, height: 844 });
    await form.getByRole("button").focus();
    await page.keyboard.press("Enter");
    await menu.waitFor();
    await page.keyboard.press("Enter");
    await menu.waitFor({ state: "detached" });
    expect(await form.getAttribute("data-submits") === "0", `${name}: the control submitted its form`);

    // Resizing alone never calls onChange anywhere.
    const changes = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-case]")].map((h) => [`${h.dataset.case}/${h.dataset.frame}`, h.dataset.changes])));
    for (const width of [280, 1440, 360, 768]) await resize(page, { width, height: 900 });
    const after = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-case]")].map((h) => [`${h.dataset.case}/${h.dataset.frame}`, h.dataset.changes])));
    expect(JSON.stringify(changes) === JSON.stringify(after), `${name}: resizing called onChange`);

    errors.forEach((e) => fail(`${name}: page error ${e}`));
    if (!failures.some((f) => f.startsWith(name))) console.log("  ok");
    await browser.close();
  }
} finally {
  await server.close();
}

console.log(failures.length ? `\n${failures.length} failure(s)` : "\nall checks passed");
process.exit(failures.length ? 1 : 0);
