// Release acceptance: four demo sites built only with the tools a person has in the ERP (creation wizard, Pages, Blog,
// Tienda y servicios, Bookings, and the visual editor), then saved, previewed, published and visited anonymously on
// desktop, tablet and phone. Catalog products and the Bookings agenda are ERP business data entered through their own
// APIs (the way those modules' verifications do); no site page or document is written by code.
//   RUNLY_WEBSITE_PRIVATE_DIR=<lab dir> WEBSITE_TEST_BROWSER=chromium|webkit [DEMOS=jewelry,landing,corporate,services] node scripts/test-website-release-demos.mjs
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright'

const privateDir = process.env.RUNLY_WEBSITE_PRIVATE_DIR ?? '.git/agent-sessions/website-release-private'
const output = resolve(process.env.RUNLY_WEBSITE_REVIEW_DIR ?? '.artifacts/website-release')
const engine = process.env.WEBSITE_TEST_BROWSER ?? 'chromium', shots = resolve(output, 'shots', `demos-${engine}`)
const only = (process.env.DEMOS ?? 'jewelry,landing,corporate,services').split(',')
const lab = JSON.parse(readFileSync(`${privateDir}/lab.json`, 'utf8')), publicPort = JSON.parse(readFileSync(`${privateDir}/public.json`, 'utf8')).port
const stamp = Date.now().toString(36)
mkdirSync(shots, { recursive: true }); mkdirSync(resolve(output, 'results'), { recursive: true })
const results = [], serverErrors = [], browserErrors = []
let lastVisit = null
const login = await fetch(`${lab.urls.api}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: lab.admin.email, password: lab.admin.password }) }).then((r) => r.json())
const token = login.data.access_token
const call = async (method, path, body) => {
  const response = await fetch(`${lab.urls.api}${path}`, { method, headers: { Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': lab.company, ...(body && { 'Content-Type': 'application/json' }), 'Idempotency-Key': `rel-${Date.now()}-${Math.random().toString(36).slice(2)}` }, body: body && JSON.stringify(body) })
  const json = await response.json(); assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(json).slice(0, 250)}`); return json.data ?? json
}
const browser = await ({ chromium, webkit }[engine]).launch()
const watch = (target) => {
  target.on('pageerror', (error) => browserErrors.push(error.message))
  target.on('response', (response) => {
    if (response.status() >= 400 && response.status() < 500 && response.url().includes('/website/')) response.text().then((body) => console.log('  4xx', response.status(), response.request().method(), new URL(response.url()).pathname, body.slice(0, 160))).catch(() => {})
    if (response.status() >= 500) serverErrors.push({ status: response.status(), path: new URL(response.url()).pathname }) })
}
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'es-MX', ignoreHTTPSErrors: true, reducedMotion: 'reduce' })
await context.addInitScript((company) => localStorage.setItem('runly-active-company', company), lab.company)
context.setDefaultTimeout(20000)
const page = await context.newPage(); watch(page)
const shot = (name, full = false) => page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: full })

// ---- Visitor (anonymous, the site's own host) ----
async function visitor(width) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 1000 }, locale: 'es-MX' })
  const settle = (fn) => async (route) => { try { await fn(route) } catch (error) { if (!/closed|disposed/i.test(error.message)) throw error } }
  await ctx.route(/https?:\/\/[^/]+\.sites\.localhost(?::\d+)?\//, settle(async (route) => {
    const req = route.request(), url = new URL(req.url())
    await route.fulfill({ response: await route.fetch({ url: `http://127.0.0.1:${publicPort}${url.pathname}${url.search}`, headers: { ...await req.allHeaders(), host: url.host } }) })
  }))
  await ctx.route((url) => url.origin === new URL(lab.urls.kong).origin && url.pathname.startsWith('/storage/'), settle(async (route) => route.fulfill({ response: await route.fetch() })))
  const visit = await ctx.newPage(); watch(visit); lastVisit = visit; return { ctx, visit }
}
const overflowFree = (target) => target.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)
async function scrollThrough(target) { await target.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 300) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 50)) } scrollTo(0, 0) }) }
async function publicPages(site, label, paths, check) {
  for (const width of [390, 834, 1440]) {
    const { ctx, visit } = await visitor(width)
    for (const path of paths) {
      const response = await visit.goto(`http://${site.hostname}:${publicPort}${path}`); assert.equal(response.status(), 200, `${label} ${path}`)
      await visit.locator('[data-atlas-page]').waitFor(); await scrollThrough(visit); await visit.waitForTimeout(1600) // entrance animations replay at the top
      assert.ok(await overflowFree(visit), `${label} ${path} ${width}: no horizontal overflow`)
      await visit.screenshot({ path: resolve(shots, `${label}-public${path.replace(/\W+/g, '-')}-${width}.png`), fullPage: true })
      await check?.(visit, width, path)
    }
    await ctx.close()
  }
}

// ---- ERP: wizard, domain, pages ----
async function createSite(mode, name) {
  await page.goto(`${lab.urls.web}/app/m/runly.website/sites/new`)
  await page.getByRole('radio', { name: new RegExp(`^${mode}`) }).click()
  await page.getByRole('button', { name: 'Siguiente', exact: true }).click()
  await page.getByLabel('Nombre del sitio').fill(name)
  await page.getByRole('button', { name: 'Siguiente', exact: true }).last().click()
  await page.getByText('Empezar en blanco', { exact: true }).click()
  await page.waitForURL((url) => /\/sites\/[0-9a-f-]{36}\/overview/.test(url.pathname), { timeout: 90000 })
  const siteId = page.url().match(/sites\/([0-9a-f-]{36})/)[1]
  await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${siteId}/domains`)
  const slug = `${name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '').slice(0, 20)}-${stamp}`
  await page.getByLabel('Nombre de la dirección').fill(slug)
  await page.getByText('Ese nombre está disponible.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Reservar dirección', exact: true }).click()
  await page.getByText(`${slug}.sites.localhost`, { exact: true }).first().waitFor()
  return { siteId, hostname: `${slug}.sites.localhost`, pages: {} }
}
async function addPage(site, key, title, home = false) {
  await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/pages`)
  await page.getByRole('button', { name: /Nueva página/ }).first().click()
  const homeBox = page.getByRole('checkbox', { name: 'Página de inicio', exact: true })
  if (await homeBox.count() && (await homeBox.isChecked()) !== home) await page.getByRole('dialog').last().locator('label', { hasText: 'Página de inicio' }).first().click()
  await page.getByLabel(/^Título(?:\s*\*)?$/).fill(title)
  await page.getByRole('button', { name: 'Crear página', exact: true }).click()
  await page.waitForURL((url) => url.pathname.includes('/editor'))
  const pageId = page.url().match(/pages\/([^/]+)\/editor/)[1]
  const all = await call('GET', `/website/sites/${site.siteId}/pages`)
  const row = (all.items ?? all).find((p) => p.id === pageId)
  site.pages[key] = { id: pageId, routePath: row.routePath }
  await editorReady()
  return site.pages[key]
}

// A site form created in the site's Formularios section, with text fields, as a person would.
async function createForm(site, name, labels) {
  await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/forms`)
  await page.getByRole('button', { name: /Nuevo formulario|Crear primer formulario/ }).first().click()
  await page.getByRole('dialog').last().getByLabel(/^Nombre/).fill(name)
  const created = page.waitForResponse((r) => r.url().endsWith('/website/forms') && r.request().method() === 'POST')
  await page.getByRole('button', { name: 'Crear formulario', exact: true }).click()
  const formId = (await (await created).json()).id
  for (const label of labels) {
    await page.getByRole('button', { name: /^(\+ )?Agregar (el primer )?campo$/ }).first().click()
    await page.getByRole('dialog').last().getByLabel(/Etiqueta/).fill(label)
    await page.getByRole('dialog').last().getByRole('button', { name: 'Agregar', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  await page.locator('[data-publishability="publishable"]').first().waitFor()
  return formId
}
// Inserts the contact form block and links it with the inspector's "Formulario del sitio" picker.
async function insertForm(formId) {
  await insertBlock('Formulario de contacto'); await category('Contenido')
  await page.getByLabel('Formulario del sitio', { exact: true }).selectOption(formId)
}

// ---- Editor ----
const editorReady = () => page.getByRole('button', { name: 'Insertar sección Portada editorial' }).waitFor({ timeout: 90000 })
async function openEditor(site, key) { await page.goto(`${lab.urls.web}/app/editor/sites/${site.siteId}/pages/${site.pages[key].id}`); await editorReady() }
const selectedId = () => page.locator('[data-block-id][data-selected="true"]').first().getAttribute('data-block-id')
const pick = async (id) => { await page.locator(`[data-block-id="${id}"] > .atlas-wb-block__select`).evaluate((node) => { node.click(); node.focus() }); await page.waitForFunction((id) => document.querySelector(`[data-block-id="${id}"]`)?.dataset.selected === 'true', id) }
const deselect = async () => { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('[data-block-id][data-selected="true"]')).catch(() => {}) }
async function category(name) { const button = page.locator('.atlas-wb-props').getByRole('button', { name, exact: true }); if (await button.count() && await button.getAttribute('aria-expanded') === 'false') await button.click() }
async function setField(label, value) { const field = page.getByLabel(label, { exact: true }).first(); await field.fill(String(value)); await field.press('Tab') }
async function setRange(label, value) { await page.getByLabel(label, { exact: true }).first().evaluate((node, value) => { const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(node, String(value)); node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true })) }, value) }
const choose = (label, value) => page.getByLabel(label, { exact: true }).first().selectOption(value)
async function insertSection(label) { await deselect(); const all = page.getByRole('button', { name: 'Todos', exact: true }); if (await all.isVisible().catch(() => false)) await all.click(); await page.getByRole('button', { name: `Insertar sección ${label}`, exact: true }).first().click(); return selectedId() }
async function insertStructure(label) { await deselect(); const all = page.getByRole('button', { name: 'Todos', exact: true }); if (await all.isVisible().catch(() => false)) await all.click(); await page.getByRole('button', { name: `Insertar estructura ${label}`, exact: true }).first().click(); return selectedId() }
async function insertBlock(label, inside = false) {
  if (!inside) await deselect()
  const all = page.getByRole('button', { name: 'Todos', exact: true }); if (await all.isVisible().catch(() => false)) await all.click()
  await page.getByRole('button', { name: `Insertar ${label}`, exact: true }).first().click(); return selectedId()
}
async function inline(id, text) {
  const node = page.locator(`[data-block-id="${id}"] [data-atlas-inline-prop]`).first()
  await node.dblclick(); await page.keyboard.press('Control+A'); await page.keyboard.insertText(text); await node.evaluate((el) => el.blur())
}
async function save(site, key) {
  const pending = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/draft') && r.status() === 200, { timeout: 30000 })
  await page.getByRole('button', { name: 'Guardar borrador', exact: true }).click(); await pending
  return call('GET', `/website/sites/${site.siteId}/pages/${site.pages[key].id}/draft`)
}
const descendants = (draft, id) => { const out = [], walk = (key) => { for (const child of Object.values(draft.document.blocks[key]?.children ?? {}).flat()) { out.push(draft.document.blocks[child]); walk(child) } }; walk(id); return out }
async function linkButtons(draft, root, hrefs) {
  const buttons = descendants(draft, root).filter((b) => b.type === 'ButtonElementBlock' || b.type === 'LinkElementBlock')
  for (const [i, b] of buttons.entries()) { await pick(b.id); await category('Contenido'); await setField('Destino', hrefs[i % hrefs.length]) }
  return buttons
}
async function editorShots(label) {
  for (const [device, name] of [['Escritorio', 'desktop'], ['Tableta', 'tablet'], ['Móvil', 'phone']]) {
    const radio = page.getByRole('radio', { name: device, exact: true })
    if (await radio.isVisible().catch(() => false)) { await radio.click(); await page.waitForTimeout(400) }
    await shot(`${label}-editor-${name}`)
  }
  await page.getByRole('radio', { name: 'Escritorio', exact: true }).click().catch(() => {})
}
async function preview() {
  await page.getByRole('button', { name: 'Vista previa privada del sitio guardado', exact: true }).click()
  await page.getByRole('link', { name: 'Abrir en otra pestaña' }).waitFor({ timeout: 60000 })
  await page.getByRole('button', { name: 'Cerrar', exact: true }).last().click()
}
async function publish(site, postTitles = []) {
  await page.getByRole('button', { name: 'Publicar lo guardado', exact: true }).click()
  const dialog = page.getByRole('dialog').last()
  for (const title of postTitles) await dialog.getByRole('checkbox', { name: `Publicar la entrada ${title}`, exact: true }).click()
  await dialog.getByRole('button', { name: 'Preparar publicación', exact: true }).click()
  await dialog.getByRole('button', { name: 'Activar versión', exact: true }).click({ timeout: 120000 })
  await dialog.getByRole('button', { name: 'Listo', exact: true }).waitFor({ timeout: 90000 })
  await dialog.getByRole('button', { name: 'Listo', exact: true }).click()
  const row = await call('GET', `/website/sites/${site.siteId}`)
  const release = await call('GET', `/website/sites/${site.siteId}/releases/${row.activeReleaseId}`)
  assert.equal(release.manifest.runtime.rendererVersion, '0.15.0')
  return release
}
async function step(name, fn) {
  const t = Date.now()
  try { const detail = await fn(); results.push({ name, result: 'passed', ms: Date.now() - t, ...detail }); console.log('ok  ', name) }
  catch (error) { await shot(`failure-${name.replace(/\W+/g, '-')}`, true).catch(() => {}); await lastVisit?.screenshot({ path: resolve(shots, `failure-visitor-${name.split(':')[0]}.png`), fullPage: true }).catch(() => {}); results.push({ name, result: 'failed', error: String(error?.message ?? error).slice(0, 600) }); console.log('FAIL', name, String(error?.message ?? error).slice(0, 300)) }
}

try {
  await page.goto(`${lab.urls.web}/app/login`)
  await page.locator('#identifier').fill(lab.admin.email); await page.locator('#password').fill(lab.admin.password)
  await page.getByRole('button', { name: /^(Acceder al sistema|Iniciar sesión)$/ }).click(); await page.waitForURL((url) => !url.pathname.includes('/login'))

  // 1. Premium jewelry store: composed hero restyled, product collection bound to the catalog, product sheet, cart, account.
  if (only.includes('jewelry')) await step('jewelry: store built in the editor, published and bought into the cart', async () => {
    const form = new FormData()
    form.set('file', new File([readFileSync('scripts/fixtures/website-w3/aurum-synthetic.png')], 'aurum-synthetic.png', { type: 'image/png' })); form.set('moduleKey', 'runly.catalog'); form.set('entityType', 'Company'); form.set('entityId', lab.company); form.set('visibility', 'public')
    const asset = (await (await fetch(`${lab.urls.api}/files/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': lab.company }, body: form })).json()).data
    // Earlier runs of this lab left products with the same names: take them off the web so the site picks this run's.
    const previous = await call('GET', `/catalog/products?limit=100&search=${encodeURIComponent('Aurora')}`).catch(() => [])
    for (const old of [...(previous.items ?? previous.data ?? previous ?? [])]) if (/^(Anillo Aurora|Aretes Lumen|Collar Orbe)$/.test(old.name)) await call('PATCH', `/catalog/products/${old.id}`, { published: false, expectedVersion: (await call('GET', `/catalog/products/${old.id}`)).revision })
    for (const name of ['Lumen', 'Orbe']) { const more = await call('GET', `/catalog/products?limit=100&search=${name}`).catch(() => []); for (const old of [...(more.items ?? more.data ?? more ?? [])]) if (/^(Aretes Lumen|Collar Orbe)$/.test(old.name)) await call('PATCH', `/catalog/products/${old.id}`, { published: false, expectedVersion: (await call('GET', `/catalog/products/${old.id}`)).revision }) }
    const products = []
    for (const [name, price] of [['Anillo Aurora', 2400], ['Aretes Lumen', 1350], ['Collar Orbe', 3100]]) products.push(await call('POST', '/catalog/products', { name, slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${stamp}`, description: 'Pieza de laboratorio, sin venta real.', product_type: 'SIMPLE', price, currency: 'MXN', published: true, cover_asset_id: asset.id, images: [asset.id] }))
    const site = await createSite('Sitio con Catálogo', 'Aurum Joyería')
    // The products the store sells are chosen in the site's Catálogo section.
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/catalog`)
    for (const product of products) {
      await page.getByPlaceholder('Buscar producto…').fill(product.name)
      const row = page.getByRole('row').filter({ hasText: product.name }).first()
      await row.getByRole('button', { name: 'Mostrar en este sitio' }).click()
      await row.getByRole('button', { name: 'Mostrar en este sitio' }).waitFor({ state: 'detached' })
    }
    await shot('jewelry-catalog-selection')
    await addPage(site, 'home', 'Inicio', true)
    const hero = await insertSection('Portada editorial')
    let draft = await save(site, 'home')
    const inner = descendants(draft, hero), title = inner.find((b) => b.type === 'TextElementBlock' && /^h1$/.test(b.props.tag ?? '')) ?? inner.find((b) => b.type === 'TextElementBlock'), image = inner.find((b) => b.type === 'ImageElementBlock')
    await inline(title.id, 'Joyería que se hereda')
    await pick(title.id); await category('Animaciones'); await page.locator('.atlas-wb-field', { has: page.getByText('Animación de entrada', { exact: true }) }).locator('select').first().selectOption('reveal-up')
    await category('Tipografía'); await setField('Tamaño del texto (px)', 56)
    if (image) {
      await pick(image.id); await category('Apariencia'); await choose('Recorte', 'arch')
      // The hero photo is uploaded from the inspector's media picker.
      await category('Contenido'); await page.getByRole('button', { name: 'Abrir selector de medios' }).first().click()
      await page.getByRole('tab', { name: 'Subir', exact: true }).click()
      await page.locator('.atlas-wb-media-modal input[type="file"]').setInputFiles('scripts/fixtures/website-w3/aurum-synthetic.png')
      await page.locator('.atlas-wb-media-modal').waitFor({ state: 'detached', timeout: 60000 })
    }
    await linkButtons(draft, hero, ['/productos', '/cuenta'])
    const collection = await insertBlock('Colección de productos personalizable')
    draft = await save(site, 'home')
    assert.equal(draft.document.blocks[collection].type, 'ProductCollectionBlock')
    // The starter card has no way into the product sheet: add a free button inside the card, bound to "Enlace al detalle".
    const card = descendants(draft, collection).find((b) => b.type === 'BoxBlock')
    await pick(card.id)
    const detailButton = await insertBlock('Botón libre', true)
    await category('Contenido'); await page.getByLabel('Propiedad', { exact: true }).selectOption('detailLink')
    await inline(detailButton, 'Ver pieza')
    draft = await save(site, 'home')
    assert.equal(draft.document.blocks[detailButton].props._bind?.field, 'detailLink')
    assert.ok(descendants(draft, collection).some((b) => b.id === detailButton), 'the button lives inside the product card')
    await editorShots('jewelry-home')
    await preview()
    await addPage(site, 'products', 'Productos'); await insertBlock('Colección de productos personalizable'); await save(site, 'products')
    await addPage(site, 'product', 'Producto'); await insertBlock('Ficha de producto personalizable'); await save(site, 'product')
    await addPage(site, 'cart', 'Carrito'); await insertBlock('Carrito y pago'); await save(site, 'cart')
    await addPage(site, 'thanks', 'Gracias'); await insertBlock('Confirmación del pedido'); await save(site, 'thanks')
    await addPage(site, 'account', 'Cuenta'); await insertBlock('Cuenta de cliente'); await save(site, 'account')
    const release = await publish(site)
    const names = products.map((p) => p.name)
    await publicPages(site, 'jewelry', ['/', site.pages.products.routePath], async (visit, width, path) => {
      if (path === '/') { await visit.locator('h1', { hasText: 'Joyería que se hereda' }).first().waitFor() }
      for (const name of names) await visit.getByText(name, { exact: true }).first().waitFor({ timeout: 20000 })
    })
    const { ctx, visit } = await visitor(390)
    await visit.goto(`http://${site.hostname}:${publicPort}/`)
    await visit.getByRole('listitem').filter({ hasText: 'Anillo Aurora' }).getByRole('link', { name: 'Ver pieza' }).first().click()
    await visit.getByRole('heading', { name: 'Anillo Aurora' }).first().waitFor().catch(async (error) => { await visit.screenshot({ path: resolve(shots, 'failure-jewelry-visitor.png'), fullPage: true }); throw error })
    await visit.getByRole('button', { name: /Agregar al carrito/ }).first().click()
    await visit.goto(`http://${site.hostname}:${publicPort}${site.pages.cart.routePath}`)
    await visit.getByText('Anillo Aurora').first().waitFor()
    await visit.screenshot({ path: resolve(shots, 'jewelry-public-cart-390.png'), fullPage: true }); await ctx.close()
    return { siteId: site.siteId, releaseId: release.id, pages: Object.keys(site.pages).length }
  })

  // 2. Tech landing: glass hero, gradient and custom shadow, hover lift, style transfer with undo/redo, phone-only size, form.
  if (only.includes('landing')) await step('landing: glass, gradient, shadow, hover, per-device type and a lead form', async () => {
    const site = await createSite('Landing page', 'Nimbus Cloud')
    const formId = await createForm(site, 'Solicitud de demo', ['Nombre', 'Correo'])
    await addPage(site, 'home', 'Inicio', true)
    const hero = await insertSection('Portada tecnológica con vidrio')
    let draft = await save(site, 'home')
    const inner = descendants(draft, hero)
    const heading = inner.find((b) => b.type === 'TextElementBlock' && /^h[12]$/.test(b.props.tag ?? '')), paragraph = inner.find((b) => b.type === 'TextElementBlock' && !/^h/.test(b.props.tag ?? 'p')), button = inner.find((b) => b.type === 'ButtonElementBlock')
    await inline(heading.id, 'Infraestructura que escala sola')
    await linkButtons(draft, hero, ['#contacto'])
    await pick(button.id); await category('Interacciones'); await setRange('Elevación al pasar el cursor', 8)
    await pick(hero); await category('Fondos'); await choose('Degradado', 'linear'); await setField('Ángulo del degradado', 135)
    await category('Bordes y sombras'); await setField('Sombra: desenfoque', 40); await setField('Sombra: desplazamiento Y', 12)
    await pick(heading.id); await page.keyboard.press('Control+Alt+KeyC'); await pick(paragraph.id); await page.keyboard.press('Control+Alt+KeyV')
    await page.keyboard.press('Control+z'); await page.keyboard.press('Control+y')
    await page.getByRole('radio', { name: 'Móvil', exact: true }).click(); await pick(heading.id); await category('Tipografía'); await setField('Tamaño del texto (px)', 30)
    await page.getByRole('radio', { name: 'Escritorio', exact: true }).click()
    await insertForm(formId)
    draft = await save(site, 'home')
    const blocks = draft.document.blocks
    assert.equal(blocks[button.id].props._hover.lift, 8); assert.equal(blocks[heading.id].props.mobileFontSize, 30)
    assert.equal(blocks[hero].props.gradientType, 'linear'); assert.equal(blocks[hero].props.shadowBlur, 40)
    assert.equal(blocks[paragraph.id].props.fontSize, blocks[heading.id].props.fontSize, 'style transfer kept after undo/redo')
    await editorShots('landing-home'); await preview()
    const release = await publish(site)
    await publicPages(site, 'landing', ['/'], async (visit, width) => {
      const node = visit.locator(`[data-atlas-block="${heading.id}"]`).first(); await node.waitFor()
      const size = await node.evaluate((el) => parseFloat(getComputedStyle(el.querySelector('h1,h2') ?? el).fontSize))
      if (width === 390) assert.equal(size, 30); else assert.notEqual(size, 30)
      const glass = await visit.locator('[data-atlas-block]').evaluateAll((nodes) => nodes.some((n) => /blur/.test(getComputedStyle(n).backdropFilter || getComputedStyle(n).webkitBackdropFilter || '')))
      assert.ok(glass, 'glass surface rendered')
    })
    return { siteId: site.siteId, releaseId: release.id }
  })

  // 3. Corporate multipage: stats with scroll effect, duplicate, group, layers, grid/row/free structures, Mis diseños reused
  //    on another page, a blog article written in the Blog section, and a contact form answered by a visitor.
  if (only.includes('corporate')) await step('corporate: several pages, reuse, layout modes, blog and a form submission', async () => {
    const site = await createSite('Sitio informativo', 'Vértice Consultores')
    await addPage(site, 'home', 'Inicio', true)
    const stats = await insertSection('Cifras y estadísticas')
    await category('Animaciones'); await choose('Efecto vinculado al desplazamiento', 'fade')
    let draft = await save(site, 'home')
    const firstStat = descendants(draft, stats).find((b) => b.type === 'TextElementBlock')
    await pick(firstStat.id); await page.keyboard.press('Control+d')
    // Grid, row and free canvas from the structures palette.
    const grid = await insertStructure('Cuadrícula 2 × 2')
    const row = await insertStructure('Fila')
    const free = await insertStructure('Lienzo libre')
    draft = await save(site, 'home')
    const freeChild = descendants(draft, free)[0]
    if (freeChild) { await pick(freeChild.id); await category('Posición'); await setField('Desplazamiento horizontal (px)', 40); await setField('Desplazamiento vertical (px)', 24) }
    // Group two stats into a container (Ctrl+G) and rename it in Capas.
    const statTexts = descendants(await save(site, 'home'), stats).filter((b) => b.type === 'TextElementBlock').slice(0, 2)
    await pick(statTexts[0].id); await page.locator(`[data-block-id="${statTexts[1].id}"] > .atlas-wb-block__select`).evaluate((n) => n.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))); await page.keyboard.press('Control+g')
    const group = await selectedId()
    await page.getByRole('tablist', { name: 'Biblioteca', exact: true }).getByRole('tab', { name: 'Capas', exact: true }).click()
    await page.locator(`[data-layer-id="${group}"]`).click(); await page.keyboard.press('F2'); await page.locator('.atlas-wb-layer__rename').fill('Cifras clave'); await page.keyboard.press('Enter')
    // Save the stats section in Mis diseños.
    const designName = `Cifras Vértice ${stamp}`
    await pick(stats)
    await page.getByRole('tablist', { name: 'Biblioteca', exact: true }).getByRole('tab', { name: 'Mis diseños', exact: true }).click()
    await page.getByLabel('Nombre del diseño', { exact: true }).fill(designName); await page.getByRole('button', { name: 'Guardar selección', exact: true }).click()
    draft = await save(site, 'home')
    assert.equal(draft.document.blocks[grid].props.layout, 'grid'); assert.equal(draft.document.blocks[group].type, 'BoxBlock'); assert.equal(draft.document.blocks[group].name, 'Cifras clave')
    assert.ok(row && free, 'row and free canvas inserted')
    await editorShots('corporate-home')
    // Second page reuses the saved design.
    await addPage(site, 'about', 'Nosotros')
    await page.getByRole('tablist', { name: 'Biblioteca', exact: true }).getByRole('tab', { name: 'Mis diseños', exact: true }).click()
    await page.getByRole('button', { name: `Insertar ${designName}`, exact: true }).click()
    const keep = page.getByRole('button', { name: 'Conservar visibilidad e insertar', exact: true }); if (await keep.isVisible().catch(() => false)) await keep.click()
    const about = await save(site, 'about')
    assert.ok(Object.values(about.document.blocks).some((b) => b.props?._scrollProgress?.effect === 'fade'), 'reused design keeps its scroll effect')
    const formId = await createForm(site, 'Contacto corporativo', ['Nombre', 'Correo', 'Mensaje'])
    await addPage(site, 'contact', 'Contacto'); await insertForm(formId); await save(site, 'contact')
    // Blog article written in the site's Blog section.
    const postTitle = `Cómo planear el crecimiento (${stamp})`
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/blog`)
    await page.getByRole('button', { name: /Nueva entrada|Crear primera entrada/ }).first().click()
    const dialog = page.getByRole('dialog').last()
    await dialog.getByLabel(/^Título/).fill(postTitle); await dialog.getByLabel(/^Resumen/).fill('Tres decisiones para crecer con orden.')
    await dialog.getByRole('button', { name: 'Crear entrada', exact: true }).click()
    await page.waitForURL((url) => /blog\/[0-9a-f-]{36}/.test(url.pathname), { timeout: 30000 })
    // The article body is written in the post's own visual editor.
    // The article is written right after creation (a re-render used to reset the new post's editor and lose it).
    await editorReady()
    const body = await insertBlock('Texto libre')
    await category('Contenido'); await page.locator('.atlas-wb-props textarea').first().fill('Crecer con orden empieza por tres decisiones: a quién servir, qué dejar de hacer y cómo medir el avance cada mes.')
    assert.ok(body)
    // A photo uploaded from the post editor's inspector is saved as file:<id> and published with the article.
    const photo = await insertBlock('Imagen libre')
    await category('Contenido'); await page.getByRole('button', { name: 'Abrir selector de medios' }).first().click()
    await page.getByRole('tab', { name: 'Subir', exact: true }).click()
    await page.locator('.atlas-wb-media-modal input[type="file"]').setInputFiles('scripts/fixtures/website-w3/aurum-synthetic.png')
    await page.locator('.atlas-wb-media-modal').waitFor({ state: 'detached', timeout: 60000 })
    const savedPost = page.waitForResponse((r) => r.url().endsWith('/save-draft') && r.status() === 200, { timeout: 30000 })
    await page.getByRole('button', { name: 'Guardar borrador', exact: true }).click()
    const savedBody = (await savedPost).request().postDataJSON()
    assert.equal(savedBody.builderData.blocks[photo].type, 'ImageElementBlock')
    assert.match(savedBody.builderData.blocks[photo].props.src, /^file:[0-9a-f-]{36}$/, 'the post photo is stored as file:<id>')
    await shot('corporate-blog-post-editor')
    // Article template page and an automatic blog index that opens it.
    await addPage(site, 'article', 'Artículo'); await insertBlock('Plantilla de artículo')
    await page.getByText(/Vista previa con «/).first().waitFor({ timeout: 30000 })
    await save(site, 'article')
    await addPage(site, 'blog', 'Blog'); await insertBlock('Índice de blog personalizable')
    await category('Contenido'); await setField('Plantilla de artículo (vacío: página propia de cada artículo)', site.pages.article.routePath)
    await save(site, 'blog')
    const release = await publish(site, [postTitle])
    const posts = await call('GET', `/website/blog/posts?siteId=${site.siteId}`)
    const post = (posts.items ?? posts).find((p) => p.title === postTitle)
    await publicPages(site, 'corporate', ['/', site.pages.about.routePath, site.pages.contact.routePath])
    // A visitor writes through the contact form; the ERP receives it.
    const { ctx, visit } = await visitor(834)
    await visit.goto(`http://${site.hostname}:${publicPort}${site.pages.contact.routePath}`)
    await visit.getByLabel(/Nombre/).first().fill('Visitante de laboratorio'); await visit.getByLabel(/Correo/).first().fill(`visitante-${stamp}@example.test`)
    await visit.getByLabel(/Mensaje/).first().fill('Quiero una cita de diagnóstico. Mensaje de laboratorio.')
    await visit.getByRole('button', { name: /Enviar/ }).first().click()
    await visit.getByText(/Mensaje enviado correctamente|Gracias|recibimos/i).first().waitFor({ timeout: 30000 })
    await visit.screenshot({ path: resolve(shots, 'corporate-public-form-sent-834.png'), fullPage: true }); await ctx.close()
    // A visitor reads the article from the blog index, rendered by the template with its title and body.
    const reader = await visitor(1440)
    await reader.visit.goto(`http://${site.hostname}:${publicPort}${site.pages.blog.routePath}`)
    await reader.visit.getByRole('link', { name: 'Leer artículo' }).first().click()
    await reader.visit.getByText(/Crecer con orden empieza/).first().waitFor({ timeout: 30000 })
    await reader.visit.getByRole('heading', { name: postTitle }).first().waitFor()
    // The uploaded post photo is pinned in the release and loads for an anonymous reader.
    const postPhoto = reader.visit.locator('[data-atlas-page] img').first()
    await postPhoto.scrollIntoViewIfNeeded(); await reader.visit.waitForFunction((img) => img.complete && img.naturalWidth > 0, await postPhoto.elementHandle(), { timeout: 30000 })
    assert.ok(!/token=|X-Amz-Signature/i.test(await postPhoto.getAttribute('src')), 'the published photo is not a signed URL')
    await reader.visit.screenshot({ path: resolve(shots, 'corporate-public-article-1440.png'), fullPage: true }); await reader.ctx.close()
    return { siteId: site.siteId, releaseId: release.id, post: Boolean(post) }
  })

  // 4. Services with bookings: agenda published in Bookings, chosen in Tienda y servicios, booked and cancelled by a visitor.
  if (only.includes('services')) await step('services: published agenda, services collection, a visitor books and cancels', async () => {
    const space = await call('POST', '/bookings/spaces', { name: 'Clínica Lumen', slug: `lumen-${stamp}`, timezone: 'America/Mexico_City', policy: { horizonDays: 30, cancelUntilMinutes: 60, rescheduleUntilMinutes: 60 } })
    const staff = await call('POST', '/bookings/resources', { name: 'Dra. Paredes', type: 'staff' })
    await call('PUT', `/bookings/spaces/${space.id}/resources`, { resourceIds: [staff.id] })
    const service = await call('POST', `/bookings/spaces/${space.id}/services`, { name: 'Consulta de valoración', kind: 'appointment', durationMinutes: 60, slotStepMinutes: 60 })
    await call('PUT', `/bookings/services/${service.id}/resources`, { resourceIds: [staff.id] })
    await call('PUT', `/bookings/spaces/${space.id}/schedule`, { rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startTime: '08:00', endTime: '20:00' })) })
    // The company publishes its agenda from Bookings (backoffice UI).
    await page.goto(`${lab.urls.web}/app/m/runly.bookings/spaces/${space.id}?tab=online`)
    await page.getByRole('switch', { name: 'Publicar este sistema' }).click()
    await page.getByText('Reservas online activadas').waitFor()
    await page.getByRole('button', { name: 'Nueva página' }).first().click()
    await page.getByLabel('Título').fill(`Agenda Lumen ${stamp}`); await page.getByLabel('Dirección (slug)').fill(`lumen-${stamp}`)
    await page.getByText('Consulta de valoración').last().click()
    await page.getByRole('switch', { name: 'Página publicada' }).click()
    await page.getByRole('button', { name: 'Crear página' }).click()
    await page.getByText('Página creada').first().waitFor()
    await page.getByText(`Agenda Lumen ${stamp}`).first().waitFor()
    const site = await createSite('Sitio informativo', 'Clínica Lumen')
    // The site publishes that agenda (Tienda y servicios).
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/commerce`)
    await page.locator('label', { hasText: `Agenda Lumen ${stamp}` }).first().click(); assert.ok(await page.getByRole('checkbox', { name: new RegExp(`^Agenda Lumen ${stamp}`) }).isChecked())
    await page.getByRole('button', { name: 'Guardar', exact: true }).first().click()
    await page.getByText('Configuración guardada').first().waitFor()
    await addPage(site, 'home', 'Inicio', true)
    const hero = await insertSection('Portada editorial'); let draft = await save(site, 'home')
    const heroTexts = descendants(draft, hero).filter((b) => b.type === 'TextElementBlock')
    await inline((heroTexts.find((b) => /^h1$/.test(b.props.tag ?? '')) ?? heroTexts[0]).id, 'Cuidamos tu salud sin filas')
    await linkButtons(draft, hero, ['#servicios', '/mi-reserva'])
    await insertBlock('Servicios reservables'); await save(site, 'home')
    await editorShots('services-home')
    await addPage(site, 'book', 'Reservar'); await insertBlock('Reservar un servicio'); await save(site, 'book')
    await addPage(site, 'manage', 'Mi reserva'); await insertBlock('Consultar mi reserva'); await save(site, 'manage')
    await openEditor(site, 'home'); draft = await save(site, 'home')
    // The services collection points at the real pages of this site.
    const collection = Object.values(draft.document.blocks).find((b) => b.type === 'ServicesCollectionBlock')
    await pick(collection.id); await category('Contenido'); await setField('Página para reservar', site.pages.book.routePath)
    await openEditor(site, 'book')
    const booking = Object.values((await save(site, 'book')).document.blocks).find((b) => b.type === 'ServiceBookingBlock')
    await pick(booking.id); await category('Contenido'); await setField('Página para consultar la reserva', site.pages.manage.routePath); await save(site, 'book')
    await openEditor(site, 'home'); await save(site, 'home')
    const release = await publish(site)
    await publicPages(site, 'services', ['/'], async (visit) => { await visit.getByText('Consulta de valoración').first().waitFor() })
    // Visitor: list -> book -> manage -> cancel.
    const { ctx, visit } = await visitor(390)
    await visit.goto(`http://${site.hostname}:${publicPort}/`)
    await visit.getByRole('link', { name: 'Reservar' }).first().click()
    await visit.waitForURL((url) => url.pathname === site.pages.book.routePath)
    const days = visit.getByRole('group', { name: 'Día', exact: true }).getByRole('button')
    let found = false
    for (let i = 2; i < 6 && !found; i++) { await days.nth(i).click(); const slotOrNone = visit.getByRole('group', { name: 'Hora', exact: true }).getByRole('button').first().or(visit.getByText(/No hay horarios/).first()); await slotOrNone.waitFor({ timeout: 20000 }); found = await visit.getByRole('group', { name: 'Hora', exact: true }).getByRole('button').first().isVisible() }
    assert.ok(found, 'a free slot within four days')
    await visit.getByRole('group', { name: 'Hora', exact: true }).getByRole('button').first().click()
    await visit.getByLabel('Nombre', { exact: true }).fill('Paciente de laboratorio'); await visit.getByLabel('Correo', { exact: true }).fill(`paciente-${stamp}@example.test`)
    await visit.getByRole('checkbox', { name: 'Acepto las políticas del servicio' }).check()
    await visit.getByRole('button', { name: /Confirmar cita|Enviar solicitud/ }).click()
    await visit.getByText(/Tu cita está confirmada|Recibimos tu solicitud/).first().waitFor({ timeout: 30000 })
    await visit.screenshot({ path: resolve(shots, 'services-public-booked-390.png'), fullPage: true })
    await visit.getByRole('link', { name: 'Ver o cambiar mi reserva' }).click()
    await visit.getByRole('button', { name: 'Cancelar reserva' }).click(); await visit.getByRole('button', { name: 'Sí, cancelar' }).click()
    await visit.getByText(/Cancelada/).first().waitFor({ timeout: 30000 })
    await visit.screenshot({ path: resolve(shots, 'services-public-cancelled-390.png'), fullPage: true }); await ctx.close()
    const reservations = await call('GET', `/bookings/spaces/${space.id}/reservations`)
    const mine = (reservations.items ?? reservations).find((r) => r.guestEmail === `paciente-${stamp}@example.test`)
    assert.equal(mine?.status, 'CANCELLED', 'the ERP agenda shows the visitor booking, cancelled')
    return { siteId: site.siteId, releaseId: release.id, reservation: mine.status }
  })

  // Site mode switch through Configuración: a store site cannot publish store blocks as an informative site, and back.
  if (only.includes('modes')) await step('modes: switching the site type in Configuración', async () => {
    const all = await call('GET', '/website/sites'); const store = (all.items ?? all).filter((s) => s.name === 'Aurum Joyería').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]
    assert.ok(store, 'jewelry site exists')
    const setType = async (label) => {
      await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${store.id}/settings`)
      const trigger = page.getByText('Tipo de sitio', { exact: true }).locator('xpath=ancestor::*[.//button][1]').getByRole('button').first(); await trigger.click(); await page.getByRole('option', { name: label, exact: true }).click()
      await page.getByRole('button', { name: 'Guardar identidad', exact: true }).click(); await page.getByText('Identidad guardada en el borrador').first().waitFor()
      const saved = await call('GET', `/website/sites/${store.id}`); assert.equal(saved.draftIdentity?.siteType, { 'Sitio informativo': 'website', 'Sitio con Catálogo': 'ecommerce' }[label])
    }
    await setType('Sitio informativo')
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${store.id}/catalog`)
    await page.getByText(/Solo disponible en sitios con Catálogo/).waitFor()
    await shot('modes-store-section-hidden')
    const pagesList = await call('GET', `/website/sites/${store.id}/pages`); const home = (pagesList.items ?? pagesList).find((p) => p.routePath === '/')
    await page.goto(`${lab.urls.web}/app/editor/sites/${store.id}/pages/${home.id}`); await editorReady()
    await page.getByRole('button', { name: 'Publicar lo guardado', exact: true }).click()
    const dialog = page.getByRole('dialog').last()
    await dialog.getByText(/Elige «Sitio con Catálogo»/).first().waitFor({ timeout: 60000 })
    assert.ok(await dialog.getByRole('button', { name: 'Preparar publicación', exact: true }).isDisabled(), 'store blocks block publication on an informative site')
    await shot('modes-publish-blocked')
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click()
    await setType('Sitio con Catálogo')
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${store.id}/catalog`)
    assert.equal(await page.getByText(/Solo disponible en sitios con Catálogo/).count(), 0, 'store sections are back')
    return {}
  })
} finally {
  writeFileSync(resolve(output, `results/demos-${engine}.json`), JSON.stringify({ engine, physicalDevice: false, results, serverErrors, browserErrors }, null, 2))
  const failed = results.filter((r) => r.result !== 'passed').length
  console.log(`${engine}: ${results.length - failed}/${results.length} passed, ${serverErrors.length} 5xx, ${browserErrors.length} browser errors`)
  if (failed || serverErrors.length) process.exitCode = 1
  await browser.close()
}
