import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.RUNLY_PERF_WEB_URL;
const stateFile = process.env.RUNLY_PERF_STATE_FILE;
const folder = process.env.RUNLY_PERF_FOLDER_ID;
const skip = !base || !stateFile || !folder;

async function context(t, mobile, storageState = stateFile) {
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const ctx = await browser.newContext({
    storageState: JSON.parse(await readFile(storageState, 'utf8')),
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    isMobile: mobile, hasTouch: mobile,
  });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  return { page, ctx };
}

test('Files keeps touch selection, pinch zoom and long-press menu with one shared trigger', { skip }, async t => {
  const { page, ctx } = await context(t, true);
  await page.goto(`${base}/app/m/runly.files?workspace=folders&folder=${encodeURIComponent(folder)}`);
  const first = page.locator('[data-item-id]').first();
  await first.waitFor();
  await page.locator('.z-200').waitFor({ state: 'detached' });
  await first.getByRole('checkbox').tap();
  await page.locator('[data-item-id][data-selected=true]').first().waitFor();
  await page.keyboard.press('Escape');
  const cdp = await ctx.newCDPSession(page);
  const box = await first.boundingBox();
  const x = box.x + 40, y = Math.min(740, box.y + 65);
  const touch = (id, x, y) => ({ id, x, y, radiusX: 1, radiusY: 1, force: 1 });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch(1, x, y), touch(2, x + 90, y)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [touch(1, x - 20, y), touch(2, x + 120, y)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForFunction(width => document.querySelector('[data-item-id]').getBoundingClientRect().width > width + 5, box.width);
  const current = await first.boundingBox();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch(1, current.x + 60, current.y + 65)] });
  await page.getByRole('menu').waitFor();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.getByRole('menuitem', { name: /Descargar/ }).first().waitFor();
  await page.keyboard.press('Escape');
  const grip = await first.getByRole('button', { name: /Arrastrar/ }).boundingBox();
  await first.evaluate(el => { window.__touchDragSource = el; });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch(7, grip.x + 12, grip.y + 12)] });
  await first.evaluate(el => {
    let root = el.parentElement;
    while (root && !(root.scrollHeight > root.clientHeight && /auto|scroll/.test(getComputedStyle(root).overflowY))) root = root.parentElement;
    (root ?? document.scrollingElement).scrollTop += 3000;
  });
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.__touchDragSource.isConnected), true);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForFunction(() => !window.__touchDragSource.isConnected);
});

test('Inventory gallery bounds a thousand tiles and marquee selects across unmounted rows', { skip }, async t => {
  const { page } = await context(t, false);
  await page.goto(`${base}/app/m/runly.inventory/inventory/media`);
  await page.locator('[data-media-id]').first().waitFor();
  await page.locator('.z-200').waitFor({ state: 'detached' });
  for (let i = 0; i < 12; i++) {
    const more = page.getByRole('button', { name: 'Cargar más', exact: true });
    if (!await more.count()) break;
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/inventory/media'),
      more.evaluate(el => el.click()),
    ]);
    const { pagination } = await response.json();
    if (pagination.page * pagination.pageSize >= pagination.total) break;
    await more.waitFor();
  }
  await page.getByRole('button', { name: 'Todas', exact: true }).click();
  assert.ok(await page.locator('[data-media-id]').count() < 150);
  const first = page.locator('[data-media-id]').first(), box = await first.boundingBox();
  await page.mouse.move(box.x + 25, box.y + 35);
  await page.mouse.down();
  await page.mouse.move(box.x + 50, box.y + 65);
  await first.evaluate(el => {
    let root = el.parentElement;
    while (root && !(root.scrollHeight > root.clientHeight && /auto|scroll/.test(getComputedStyle(root).overflowY))) root = root.parentElement;
    (root ?? document.scrollingElement).scrollTop += 3000;
  });
  await page.mouse.move(box.x + 200, 750);
  await page.mouse.up();
  const selected = page.getByRole('button', { name: /^Quitar \(/ });
  await selected.waitFor();
  assert.ok(Number((await selected.textContent()).match(/\d+/)[0]) > 20);
  assert.ok(await page.locator('[data-media-id]').count() < 150);
  await selected.click();
  await page.locator('[data-media-id]').filter({ has: page.locator('img') }).first().getByRole('button').first().click();
  await page.getByRole('button', { name: 'Cerrar visor', exact: true }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] img')].some(img => img.naturalWidth > 0));
  await page.getByRole('button', { name: 'Cerrar visor', exact: true }).click();
});

test('Catalog keeps batching through column normalization and resolves full images only when opened', { skip }, async t => {
  const { page } = await context(t, false, process.env.RUNLY_PERF_CATALOG_STATE_FILE ?? stateFile);
  let batches = 0, singles = 0, originals = 0;
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path === '/catalog/products/image-urls') batches++;
    if (/^\/catalog\/products\/image-urls\/[^/]+$/.test(path)) singles++;
    if (path.includes('/storage/v1/object/sign/')) originals++;
  });
  await page.goto(`${base}/app/m/runly.catalog`);
  await page.getByText(/Producto sintetico/).first().waitFor();
  await page.locator('.z-200').waitFor({ state: 'detached' });
  await page.waitForFunction(() => [...document.querySelectorAll('table img')].some(img => img.naturalWidth > 0));
  assert.ok(batches > 0, 'Column normalization must preserve the batch resolver');
  assert.equal(singles, 0);
  assert.equal(originals, 0);
  assert.ok(await page.locator('table img').evaluateAll(images => images.filter(img => img.naturalWidth).every(img => img.src.startsWith('data:image/webp;') && img.naturalWidth <= 96)));
  await page.getByRole('button', { name: 'Ver imagen', exact: true }).first().click();
  await page.getByRole('button', { name: 'Cerrar visor', exact: true }).waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] img')].some(img => img.naturalWidth > 0));
  assert.ok(singles > 0, 'Explicit viewer can resolve the original');
  await page.getByRole('button', { name: 'Cerrar visor', exact: true }).click();
});
