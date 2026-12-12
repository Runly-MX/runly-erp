// F05-B editor lab: the REAL Ticket Designer screens in a real Chromium (Playwright) against the REAL template routes on
// a disposable PostgreSQL (apps/api/scripts/offline-real-backend.mjs). Synthetic data only; only the session, the active
// company and the API origin are stubbed (lab/receipt-designer/stubs.jsx). Screenshots: .artifacts/f05b/editor-*.png.
// Run: node apps/desktop/scripts/receipt-designer-lab.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { chromium } from 'playwright'
import { startRealBackend } from '../../api/scripts/offline-real-backend.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../../..')
const lab = resolve(here, '../lab/receipt-designer')
const out = join(root, '.artifacts/f05b')
mkdirSync(out, { recursive: true })
const results = [], metrics = {}
let current
const step = async (name, fn) => {
  try { const note = await fn(); results.push({ name, ok: true, note }); console.log(`OK   ${name}${note ? ` - ${note}` : ''}`) }
  catch (e) { await current?.screenshot({ path: join(out, `editor-fail-${name.split(' ')[0]}.png`) }).catch(() => {}); results.push({ name, ok: false, note: e.message.split('\n')[0] }); console.log(`FAIL ${name} - ${e.message.split('\n')[0]}`) }
}
const assert = (c, m) => { if (!c) throw new Error(m) }
const ALL = ['view', 'create', 'edit', 'publish', 'assign', 'archive', 'import', 'export', 'testPrint'].map((a) => `pos.receiptDesign.${a}`).concat('pos.admin.read').join(',')

const be = await startRealBackend({ products: 5 })
const stub = join(lab, 'stubs.jsx')
const vite = await createServer({
  configFile: false, root: lab, logLevel: 'warn', plugins: [react(), tailwindcss()],
  resolve: { alias: [{ find: /^.*\/auth\/AuthProvider(\.jsx)?$/, replacement: stub }, { find: /^.*\/company\/ActiveCompanyProvider(\.jsx)?$/, replacement: stub }, { find: /^.*\/lib\/runly(\.js)?$/, replacement: stub }] },
  server: { port: 0, host: '127.0.0.1', strictPort: false, fs: { allow: [root] }, proxy: { '/pos': { target: be.apiUrl, changeOrigin: true } } },
})
await vite.listen()
const origin = `http://127.0.0.1:${vite.config.server.port === 0 ? vite.httpServer.address().port : vite.httpServer.address().port}`
const browser = await chromium.launch()
const consoleErrors = []
const open = async ({ perms = ALL, theme = 'light', width = 1600, height = 1000, start } = {}) => {
  const page = await browser.newPage({ viewport: { width, height } })
  current = page
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  page.on('pageerror', (e) => consoleErrors.push(String(e)))
  const t0 = Date.now()
  await page.goto(`${origin}/?perms=${encodeURIComponent(perms)}&theme=${theme}${start ? `&start=${encodeURIComponent(start)}` : ''}`)
  return { page, t0 }
}
const shot = (page, name) => page.screenshot({ path: join(out, `editor-${name}.png`), fullPage: true })
const frameText = async (page) => (await page.locator('iframe[title^="Vista previa"]').first().getAttribute('srcdoc')) ?? ''
let editorUrl

try {
  await step('E1 empty list (light, desktop)', async () => {
    const { page, t0 } = await open()
    await page.getByRole('heading', { name: 'Diseños de comprobante' }).waitFor()
    await page.getByText('Sin diseños', { exact: true }).first().waitFor()
    metrics.listLoadMs = Date.now() - t0
    await shot(page, '01-list-empty')
    await page.close()
    return `${metrics.listLoadMs} ms`
  })
  await step('E2 create Moderno 80 mm for sales from the dialog and land in the editor', async () => {
    const { page } = await open()
    await page.getByRole('button', { name: 'Nuevo diseño' }).click()
    await page.getByRole('radio', { name: /Moderno/ }).click()
    await page.getByRole('button', { name: 'Crear y editar' }).click()
    const t0 = Date.now()
    await page.getByRole('list', { name: 'Bloques del documento' }).waitFor()
    await page.locator('iframe[title^="Vista previa"]').first().waitFor()
    metrics.editorLoadMs = Date.now() - t0
    const html = await frameText(page)
    assert(html.includes('DEMO-C01-00000042') && html.includes('TOTAL MXN'), 'preview renders the demo sale')
    editorUrl = (await be.db.posReceiptTemplate.findFirst({ orderBy: { createdAt: 'desc' } })).id
    await shot(page, '02-editor-light')
    await page.close()
    return `${metrics.editorLoadMs} ms al editor`
  })
  const start = () => `/app/m/runly.identity/identity/receipt-designs/${editorUrl}`
  await step('E3 add a custom text, edit it in the inspector and see it in the preview', async () => {
    const { page } = await open({ start: start() })
    await page.getByRole('list', { name: 'Bloques del documento' }).waitFor()
    await page.getByRole('button', { name: 'Agregar Texto personalizado' }).click()
    const box = page.getByLabel('Texto', { exact: true })
    await box.fill('')
    const t0 = Date.now()
    await box.fill('Síguenos en redes · ¡Vuelve pronto!')
    await page.waitForFunction(() => document.querySelector('iframe[title^="Vista previa"]')?.getAttribute('srcdoc')?.includes('Vuelve pronto'))
    metrics.previewUpdateMs = Date.now() - t0
    await page.getByRole('button', { name: 'Guardar borrador' }).click()
    await page.getByText('Borrador guardado.').waitFor()
    await page.close()
    return `vista previa en ${metrics.previewUpdateMs} ms`
  })
  await step('E4 a forged amount is refused in place and blocks publishing', async () => {
    const { page } = await open({ start: start() })
    await page.getByRole('list', { name: 'Bloques del documento' }).waitFor()
    await page.getByRole('button', { name: /^Texto personalizado/ }).first().click()
    await page.getByLabel('Texto', { exact: true }).fill('TOTAL $0.00')
    await page.getByRole('alert').filter({ hasText: 'no se puede publicar' }).waitFor()
    assert(await page.getByRole('button', { name: 'Publicar' }).isDisabled(), 'publish disabled')
    await shot(page, '03-forged-text-refused')
    await page.keyboard.press('Escape')
    await page.close()
  })
  await step('E5 reorder with the keyboard (grip, space, arrow), undo and redo', async () => {
    const { page } = await open({ start: start() })
    await page.getByRole('list', { name: 'Bloques del documento' }).waitFor()
    const names = async () => page.locator('[role="listitem"] button[aria-pressed] span.font-medium').allInnerTexts()
    const before = await names()
    await page.getByRole('button', { name: 'Mover Sucursal' }).focus()
    await page.keyboard.press('Space'); await page.waitForTimeout(150)
    await page.keyboard.press('ArrowUp'); await page.waitForTimeout(150)
    await page.keyboard.press('Space'); await page.waitForTimeout(300)
    const after = await names()
    assert(after.indexOf('Sucursal') === before.indexOf('Sucursal') - 1, `moved up (${before.indexOf('Sucursal')} -> ${after.indexOf('Sucursal')})`)
    await page.locator('body').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Control+z'); await page.waitForTimeout(150)
    assert(JSON.stringify(await names()) === JSON.stringify(before), 'undo restores the order')
    await page.keyboard.press('Control+y'); await page.waitForTimeout(150)
    assert(JSON.stringify(await names()) === JSON.stringify(after), 'redo reapplies')
    await page.close()
  })
  await step('E6 protected blocks: no delete or duplicate, Delete key does nothing, conditions hidden', async () => {
    const { page } = await open({ start: start() })
    await page.getByRole('list', { name: 'Bloques del documento' }).waitFor()
    const count = await page.locator('[role="listitem"]').count()
    await page.getByRole('list', { name: 'Bloques del documento' }).getByRole('button', { name: /^Total/ }).click()
    assert(await page.locator('[role="listitem"]').filter({ has: page.locator('span.font-medium', { hasText: /^Total$/ }) }).getByRole('button', { name: 'Eliminar' }).count() === 0, 'no delete on Total')
    await page.keyboard.press('Delete'); await page.waitForTimeout(150)
    assert(await page.locator('[role="listitem"]').count() === count, 'Delete ignored')
    assert(await page.getByText('Obligatorio. El total no puede ocultarse ni modificarse.').isVisible(), 'inspector explains')
    assert(await page.getByLabel('Mostrar').count() === 0, 'no condition for protected')
    assert(await page.locator('[role="listitem"]').filter({ has: page.locator('span.font-medium', { hasText: /^Total$/ }) }).count() === 1, 'one Total row')
    assert(await page.getByRole('button', { name: 'Total: ya está en el documento' }).isDisabled(), 'library locks it')
    await page.close()
  })
  await step('E7 fix the text, publish V1 with compatibility warnings, assign it to the company', async () => {
    const { page } = await open({ start: start() })
    await page.getByRole('list', { name: 'Bloques del documento' }).waitFor()
    await page.getByRole('button', { name: 'Publicar' }).click()
    await page.getByText('Avisos de compatibilidad').waitFor()
    await shot(page, '04-publish-dialog')
    await page.getByRole('dialog').getByRole('button', { name: 'Publicar' }).click()
    await page.getByText(/Versión V1 publicada/).waitFor()
    const v = await be.db.posReceiptTemplateVersion.findFirst({ where: { templateId: editorUrl } })
    assert(v?.version === 1 && v.body.blocks.some((b) => b.type === 'text' && b.props.text.includes('Vuelve pronto')), 'V1 stored with the saved draft')
    await page.close()
    const list = await open()
    await list.page.getByRole('heading', { name: 'Asignaciones' }).waitFor()
    await list.page.getByLabel('Diseño de Venta').first().click()
    await list.page.getByRole('option', { name: /Moderno/ }).click()
    await list.page.getByText(/Asignación guardada/).waitFor()
    const a = await be.db.posReceiptTemplateAssignment.findFirst({ where: { scope: 'COMPANY', documentType: 'SALE' } })
    assert(a?.templateId === editorUrl, 'assignment stored')
    await shot(list.page, '05-list-assigned')
    await list.page.close()
  })
  await step('E8 dark theme and graphic vs ESC/POS text at 58 mm', async () => {
    const { page } = await open({ start: start(), theme: 'dark' })
    await page.getByRole('list', { name: 'Bloques del documento' }).waitFor()
    await shot(page, '06-editor-dark')
    await page.getByRole('radio', { name: '58 mm' }).click()
    await page.getByRole('radio', { name: 'Texto ESC/POS' }).click()
    const text = await page.getByLabel('Texto que recibe la impresora').innerText()
    assert(text.split('\n').every((l) => [...l].length <= 32), 'every line fits 32 columns')
    await page.getByRole('radio', { name: 'Nombres largos' }).click()
    await page.getByRole('radio', { name: 'Reimpresión' }).click()
    const long = await page.getByLabel('Texto que recibe la impresora').innerText()
    assert(long.includes('*** COPIA ***') && long.includes('987,654.32') && long.split('\n').every((l) => [...l].length <= 32), 'long names, big amounts, copy mark, 32 columns')
    await shot(page, '07-escpos-58-long-copy-dark')
    await page.close()
  })
  await step('E9 small screen (390x844): sections as tabs, library adds and returns to the document', async () => {
    const { page } = await open({ start: start(), width: 390, height: 844 })
    // At this width the section switcher is the adaptive dropdown of SegmentedControl.
    const section = async (name) => { await page.getByRole('button', { name: /^Sección:/ }).click(); await page.getByRole('menuitemradio', { name }).click() }
    await page.getByRole('button', { name: 'Sección: Documento' }).waitFor()
    await shot(page, '08-mobile-document')
    await section('Bloques')
    await page.getByRole('button', { name: 'Agregar Separador' }).click()
    await page.getByRole('list', { name: 'Bloques del documento' }).waitFor({ state: 'visible' })
    await section('Vista previa')
    await page.locator('iframe[title^="Vista previa"]').first().waitFor()
    await shot(page, '09-mobile-preview')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    assert(overflow <= 1, `no horizontal page overflow (${overflow}px)`)
    await page.close()
  })
  await step('E10 view-only user sees no editing; a cashier without the permission is refused', async () => {
    const viewer = await open({ start: start(), perms: 'pos.receiptDesign.view' })
    await viewer.page.getByRole('list', { name: 'Bloques del documento' }).waitFor()
    for (const name of ['Guardar borrador', 'Publicar', 'Deshacer']) assert(await viewer.page.getByRole('button', { name }).count() === 0, `${name} hidden`)
    assert(await viewer.page.getByLabel('Nombre del diseño').isDisabled(), 'name read-only')
    await viewer.page.close()
    const cashier = await open({ perms: 'pos.terminal.use,pos.caja.operate' })
    await cashier.page.getByText('No tienes permiso para ver los diseños de comprobante.').waitFor()
    await cashier.page.close()
  })
  await step('E11 no console errors across the session', async () => {
    const real = consoleErrors.filter((e) => !/Download the React DevTools|favicon/.test(e))
    assert(real.length === 0, real.slice(0, 3).join(' | '))
  })
} finally {
  await browser.close().catch(() => {})
  await vite.close().catch(() => {})
  await be.stop()
}
writeFileSync(join(out, 'editor-lab.json'), JSON.stringify({ at: new Date().toISOString(), results, metrics }, null, 2))
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} OK`, JSON.stringify(metrics))
process.exit(failed.length ? 1 : 0)
