import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.RUNLY_PERF_WEB_URL;
const stateFile = process.env.RUNLY_PERF_STATE_FILE;
const folder = process.env.RUNLY_PERF_FOLDER_ID;

// Run against the disposable performance corpus (at least 1,000 synthetic files).
test('Files virtual grid scrolls, keeps keyboard selection visible and shares its ref with zoom', {
  skip: !base || !stateFile || !folder,
}, async t => {
  assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Isolated local lab required');
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    storageState: JSON.parse(await readFile(stateFile, 'utf8')),
  });
  await context.addInitScript(() => localStorage.setItem('runly-view-mode-files', 'grid'));
  const page = await context.newPage();
  await page.goto(`${base}/app/m/runly.files?workspace=folders&folder=${encodeURIComponent(folder)}`);
  await page.locator('[data-item-id]').first().waitFor();
  for (let i = 0; i < 25; i++) {
    const more = page.getByRole('button', { name: 'Cargar más', exact: true });
    if (!await more.count()) break;
    await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/files'),
      more.evaluate(button => button.click()),
    ]);
    await page.waitForTimeout(50);
  }
  assert.equal(await page.getByRole('button', { name: 'Cargar más', exact: true }).count(), 0);
  const firstId = await page.locator('[data-item-id]').first().getAttribute('data-item-id');
  await page.locator('[data-item-id]').first().evaluate(element => {
    let root = element.parentElement;
    while (root && !(root.scrollHeight > root.clientHeight && /auto|scroll/.test(getComputedStyle(root).overflowY))) root = root.parentElement;
    if (!root) throw Error('Scrollable explorer required');
    root.scrollTop = 5000;
  });
  await page.waitForFunction(id => document.querySelector('[data-item-id]')?.dataset.itemId !== id, firstId);
  assert.ok(await page.locator('[data-item-id]').count() < 200);

  const visible = page.locator('[data-item-id]').filter({ visible: true });
  // Overscan includes offscreen cells; use the first cell actually inside the viewport.
  const index = await visible.evaluateAll(elements => elements.findIndex(element => {
    const box = element.getBoundingClientRect();
    return box.top > 100 && box.bottom < 900;
  }));
  assert.ok(index >= 0);
  await visible.nth(index).click();
  const keyboard = page.locator('div[tabindex="0"]:has([data-item-id])').last();
  await keyboard.focus();
  for (let i = 0; i < 20; i++) await keyboard.press('ArrowDown');
  await page.waitForFunction(() => {
    const selected = document.querySelector('[data-item-id][data-selected="true"]');
    const box = selected?.getBoundingClientRect();
    return box && box.top >= 0 && box.bottom <= innerHeight;
  });
  assert.equal(await page.locator('[data-item-id][data-selected="true"]').count(), 1);

  const zoom = page.getByRole('button', { name: 'Menos columnas (tiles más grandes)', exact: true });
  await zoom.scrollIntoViewIfNeeded();
  const before = (await page.locator('[data-item-id]').first().boundingBox()).width;
  await zoom.click();
  await page.waitForFunction(width => document.querySelector('[data-item-id]').getBoundingClientRect().width > width, before);
  const tile = await page.locator('[data-item-id]').first().boundingBox();
  await page.mouse.move(tile.x + tile.width / 2, tile.y + tile.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -80);
  await page.keyboard.up('Control');
  await page.waitForFunction(width => document.querySelector('[data-item-id]').getBoundingClientRect().width > width, tile.width);
});
