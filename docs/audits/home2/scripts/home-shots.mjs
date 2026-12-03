// Screenshots of the real Home for H1 review. Usage:
// node --env-file=.env docs/audits/home2/scripts/home-shots.mjs <base> <storageState> <outDir> <label> [cases...]
// cases: home (default) | all  -> see CASES below
import { chromium } from 'playwright';
import fs from 'node:fs'; import path from 'node:path';

const [, , BASE, STATE, OUT, LABEL, ...wanted] = process.argv;
const COMPANY = process.env.PERF_COMPANY_ID ?? '';
fs.mkdirSync(OUT, { recursive: true });
const errors = [];

async function open(browser, { width, height, dark, mobile }) {
  const ctx = await browser.newContext({ storageState: STATE, viewport: { width, height }, deviceScaleFactor: 1, isMobile: !!mobile, hasTouch: !!mobile, locale: 'es-MX' });
  await ctx.addInitScript(([id, isDark]) => {
    try { if (id) localStorage.setItem('runly-active-company', id); localStorage.setItem('runly-theme', JSON.stringify({ state: { isDark }, version: 0 })); } catch {}
  }, [COMPANY, !!dark]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${width}${dark ? 'd' : 'l'}: ${String(e.message).slice(0, 200)}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${width}${dark ? 'd' : 'l'} console: ${m.text().slice(0, 200)}`); });
  return { ctx, page };
}

async function home(page, view = '') {
  await page.goto(`${BASE}/app/home${view ? `?view=${view}` : ''}`, { waitUntil: 'load', timeout: 120000 });
  await page.locator('main h1, main [data-home-view]').first().waitFor({ timeout: 120000 });
  await page.waitForTimeout(2500);
}

const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${LABEL}-${name}.png`) });
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const CASES = {
  async home(b) {
    for (const [w, h, mobile] of [[1440, 900], [390, 844, true]]) for (const dark of [false, true]) {
      const { ctx, page } = await open(b, { width: w, height: h, dark, mobile });
      await home(page); await shot(page, `inicio-${w}-${dark ? 'dark' : 'light'}`); await ctx.close();
    }
  },
  async widths(b) {
    for (const w of [320, 360, 390, 768, 1024, 1440, 1920]) for (const dark of [false, true]) {
      const { ctx, page } = await open(b, { width: w, height: w < 768 ? 800 : 1000, dark, mobile: w < 768 });
      for (const v of ['', 'space', 'apps']) {
        await home(page, v);
        const o = await overflow(page);
        if (o > 0) errors.push(`overflow ${o}px at ${w} ${v || 'inicio'} ${dark ? 'dark' : 'light'}`);
        if (w === 1920 || w === 320 || w === 768) await shot(page, `${v || 'inicio'}-${w}-${dark ? 'dark' : 'light'}`);
      }
      await ctx.close();
    }
  },
  async views(b) {
    for (const [w, h, mobile] of [[1440, 900], [390, 844, true]]) {
      const { ctx, page } = await open(b, { width: w, height: h, mobile });
      for (const v of ['space', 'apps']) { await home(page, v); await shot(page, `${v}-${w}`); await page.screenshot({ path: path.join(OUT, `${LABEL}-${v}-${w}-full.png`), fullPage: true }); }
      await ctx.close();
    }
  },
  async composer(b) {
    for (const [w, h, mobile] of [[1440, 900], [390, 844, true]]) for (const dark of [false, true]) {
      const { ctx, page } = await open(b, { width: w, height: h, dark, mobile });
      await home(page);
      const input = page.getByRole('combobox').first();
      await input.click(); await page.waitForTimeout(400);
      await shot(page, `composer-focus-${w}-${dark ? 'dark' : 'light'}`);
      await input.fill('inv'); await page.waitForTimeout(1500);
      await shot(page, `composer-results-${w}-${dark ? 'dark' : 'light'}`);
      await input.fill('zzqxw'); await page.getByText('Buscando...').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {}); await page.waitForTimeout(300);
      await shot(page, `composer-empty-${w}-${dark ? 'dark' : 'light'}`);
      await ctx.close();
    }
  },
  async keyboard(b) {
    const { ctx, page } = await open(b, { width: 1440, height: 900 });
    await home(page);
    await page.locator('body').click({ position: { x: 5, y: 300 } });
    await page.keyboard.press('Control+k'); await page.waitForTimeout(300);
    const focused = await page.evaluate(() => document.activeElement?.getAttribute('role'));
    if (focused !== 'combobox') errors.push(`Ctrl+K on Home focused ${focused}`);
    await page.keyboard.type('notas'); await page.waitForTimeout(1500);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    await shot(page, 'keyboard-nav');
    await page.keyboard.press('Escape'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
    await shot(page, 'keyboard-tab');
    await ctx.close();
  },
};

const browser = await chromium.launch();
try {
  for (const c of wanted.length ? wanted : ['home']) await CASES[c](browser);
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, `${LABEL}-errors.json`), JSON.stringify(errors, null, 2));
  console.log(`errors: ${errors.length}`); errors.slice(0, 15).forEach((e) => console.log(' ', e));
}
