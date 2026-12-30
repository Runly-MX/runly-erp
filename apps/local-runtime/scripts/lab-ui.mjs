// D3: real operator paths for labs. AirFlow keeps the till tools in the Caja sheet and the connection and Edge tools on
// the Conexión screen. A lab reaches them the way a cashier does (rail button, status button) and then clicks for real:
// Playwright checks that the target is visible, stable, not covered by another layer and enabled. Never dispatchEvent.
const state = (page) => page.evaluate(() => ({ screen: document.getElementById('app').dataset.screen, sheet: document.getElementById('app').dataset.sheet ?? null, tool: document.getElementById('app').dataset.tool ?? null }))
const wait = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 8000 })

export async function openTill(page) {
  const now = await state(page)
  if (now.sheet === 'till' && !now.tool) return
  if (now.tool) { await page.click('#sheetBack'); return wait(page, () => !document.getElementById('app').dataset.tool) } // one tool at a time: back to the list
  await page.click('#nav button[data-go="till"]')
  await wait(page, () => document.getElementById('app').dataset.sheet === 'till')
}

export async function openSync(page) {
  if ((await state(page)).screen === 'sync') return
  if ((await state(page)).sheet) await page.click('#sheetClose') // the panel covers the status button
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

/** Unfolds "Opciones avanzadas" and similar sections of the panel, as someone who needs them does. */
export async function unfold(page, root = '#tillform') {
  for (const s of await page.locator(`${root} details:not([open]) > summary`).all()) if (await s.isVisible()) await s.click()
}
/** The supervisor's authorization: chosen by name, then their PIN. */
export async function authorize(page, userId, pin, root = '.panel.ask') {
  await page.selectOption(`${root} select[aria-label="Supervisor"]`, userId)
  await page.fill(`${root} input[aria-label="PIN del supervisor"]`, pin)
  await page.click(`${root} button[type="submit"]`)
}

/** A document amount as the screens print it: '4860.00' -> '$4,860.00'. */
export const shown = (amount) => `$${String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
