// D3: real operator paths for labs. AirFlow keeps the till tools in the Caja sheet and the connection and Edge tools on
// the Conexión screen. A lab reaches them the way a cashier does (rail button, status button) and then clicks for real:
// Playwright checks that the target is visible, stable, not covered by another layer and enabled. Never dispatchEvent.
const state = (page) => page.evaluate(() => ({ screen: document.getElementById('app').dataset.screen, sheet: document.getElementById('app').dataset.sheet ?? null }))
const wait = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 })

export async function openTill(page) {
  if ((await state(page)).sheet === 'till') return
  await page.click('#nav button[data-go="till"]')
  await wait(page, () => document.getElementById('app').dataset.sheet === 'till')
}

export async function openSync(page) {
  if ((await state(page)).screen === 'sync') return
  await page.click('#statusBtn')
  await wait(page, () => document.getElementById('app').dataset.screen === 'sync')
}

/** Back to the sale screen with the sheet closed, as a cashier would (Cerrar panel, Vender). */
export async function toSale(page) {
  if ((await state(page)).sheet) await page.click('#sheetClose')
  if ((await state(page)).screen !== 'sale') await page.click('#nav button[data-go="sale"]')
  await wait(page, () => document.getElementById('app').dataset.screen === 'sale' && !document.getElementById('app').dataset.sheet)
}

/** Opens the place that holds `sel`, then a real click. */
export async function tap(page, sel, opts = {}) {
  // Already on screen (e.g. the recovery panel of a revoked register): click it where it is.
  if (await page.isVisible(sel)) return page.click(sel, { timeout: 10000, ...opts })
  if (/^#till/.test(sel)) await openTill(page)
  else if (/^#(edge|commerce|recovery)/.test(sel)) await openSync(page)
  await page.click(sel, { timeout: 10000, ...opts })
}
