// Mercado Next acceptance on the disposable lab: chosen in the real creation wizard, edited in the Atlas editor (layers,
// inline text, image replacement, animation, section order, saved designs, global components, per-page exceptions,
// theme), published and visited anonymously at 390/834/1440, then searched, filtered, favorited and bought end to end
// against the simulated Stripe. Business data only goes through the modules' own APIs (Catalog products with photos,
// categories, brands, variants, stock and compare prices; store settings). No page document is written by code.
//   PHASE=build  RUNLY_WEBSITE_PRIVATE_DIR=<lab dir> node scripts/test-website-mercado.mjs      (Chromium, creates the site)
//   PHASE=visit  WEBSITE_TEST_BROWSER=chromium|webkit node scripts/test-website-mercado.mjs     (visitor + buyer)
//   PHASE=volume WEBSITE_TEST_BROWSER=chromium|webkit node scripts/test-website-mercado.mjs     (after both visits: +120 products)
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright'

const privateDir = process.env.RUNLY_WEBSITE_PRIVATE_DIR ?? '.git/agent-sessions/mercado-private'
const output = resolve(process.env.RUNLY_WEBSITE_REVIEW_DIR ?? '.artifacts/website-mercado')
const phase = process.env.PHASE ?? 'build', engine = phase === 'build' ? 'chromium' : (process.env.WEBSITE_TEST_BROWSER ?? 'chromium')
const shots = resolve(output, 'shots', phase === 'build' ? 'editor' : `public-${engine}`)
mkdirSync(shots, { recursive: true }); mkdirSync(resolve(output, 'results'), { recursive: true })
const lab = JSON.parse(readFileSync(`${privateDir}/lab.json`, 'utf8')), publicPort = JSON.parse(readFileSync(`${privateDir}/public.json`, 'utf8')).port
const siteFile = resolve(output, 'results', 'mercado-site.json')
const stamp = Date.now().toString(36)
const results = [], serverErrors = [], browserErrors = [], abortedOnNavigation = []
const PAY = 'https://127.0.0.1:4292'
const CATEGORIES = [['tecnologia', 'Tecnología'], ['hogar', 'Hogar'], ['cocina', 'Cocina'], ['moda', 'Moda'], ['belleza', 'Belleza'], ['deportes', 'Deportes'], ['mascotas', 'Mascotas'], ['ninos', 'Niños']]
const PAGES = ['/', '/catalogo', '/categorias', '/buscar', '/ofertas', '/producto', '/carrito', '/cuenta', '/pedidos', '/gracias', '/nosotros', '/contacto', '/ayuda', '/envios', '/privacidad', '/terminos']
const BRAND = 'Brote Market'

const login = await fetch(`${lab.urls.api}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: lab.admin.email, password: lab.admin.password }) }).then((r) => r.json())
const token = login.data.access_token
const headers = () => ({ Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': lab.company, 'Idempotency-Key': `mercado-${Date.now()}-${Math.random().toString(36).slice(2)}` })
const call = async (method, path, body) => {
  const response = await fetch(`${lab.urls.api}${path}`, { method, headers: { ...headers(), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) })
  const json = await response.json().catch(() => ({})); assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(json).slice(0, 300)}`); return json.data ?? json
}
const upload = async (file) => {
  const form = new FormData()
  form.set('file', new File([readFileSync(`scripts/fixtures/website-mercado/${file}.webp`)], `${file}.webp`, { type: 'image/webp' })); form.set('moduleKey', 'runly.catalog'); form.set('entityType', 'Company'); form.set('entityId', lab.company); form.set('visibility', 'public')
  const json = await (await fetch(`${lab.urls.api}/files/upload`, { method: 'POST', headers: headers(), body: form })).json(); assert.ok(json.data?.id, `upload ${file}`); return json.data.id
}

const browser = await ({ chromium, webkit }[engine]).launch()
const watch = (target) => {
  // WebKit reports a same-origin fetch it cancels because the test moved on as "access control checks"; settled pages
  // raise none (checked separately), so those are kept apart from real page errors.
  target.on('pageerror', (error) => (engine === 'webkit' && /due to access control checks/.test(error.message) && error.message.includes(new URL(target.url()).host) ? abortedOnNavigation : browserErrors).push(`${target.url()} ${error.message}`))
  target.on('response', (response) => { if (response.status() >= 500) serverErrors.push({ status: response.status(), path: new URL(response.url()).pathname }) })
}
let lastPage = null
async function step(name, fn) {
  const t = Date.now()
  try { const detail = await fn(); results.push({ name, result: 'passed', ms: Date.now() - t, ...detail }); console.log('ok  ', name) }
  catch (error) { await lastPage?.screenshot({ path: resolve(shots, `failure-${name.replace(/\W+/g, '-').slice(0, 60)}.png`), fullPage: true }).catch(() => {}); results.push({ name, result: 'failed', error: String(error?.message ?? error).slice(0, 600) }); console.log('FAIL', name, String(error?.message ?? error).slice(0, 400)) }
}

// A varied disposable catalog: eight categories, brands, discounts (compare price), sold-out items, products sold by
// option with stock on some options only, and option-level prices. Lab products only; nothing is sold or charged.
const SPECS = [
  { name: 'Bocina Inteligente Nube', category: 'tecnologia', brand: 'Sonar', price: 1899, compare: 2299, images: ['p-speaker'], stock: 10, text: 'Bocina con asistente de voz y sonido de 360 grados.' },
  { name: 'Audífonos Inalámbricos Brisa', category: 'tecnologia', brand: 'Sonar', price: 1299, images: ['p-earbuds'], stock: 0, text: 'Audífonos con estuche de carga y cancelación de ruido.' },
  { name: 'Reloj Inteligente Pulso', category: 'tecnologia', brand: 'Pulso', price: 2899, images: ['p-watch', 'p-watch-b'], option: ['Correa', { Salvia: 2899, Grafito: 2999 }], stocks: { Salvia: 4, Grafito: 0 }, text: 'Pantalla siempre activa, ritmo cardiaco y notificaciones.' },
  { name: 'Lámpara de Cerámica Alba', category: 'hogar', brand: 'Casa Brote', price: 1450, images: ['p-lamp'], stock: 5, text: 'Base de cerámica esmaltada y pantalla de lino.' },
  { name: 'Florero de Gres', category: 'hogar', brand: 'Casa Brote', price: 620, compare: 780, images: ['p-vase'], stock: 7, text: 'Gres de alta temperatura con acabado mate.' },
  { name: 'Vela Aromática Ámbar', category: 'hogar', price: 340, images: ['p-candle'], stock: 20, text: 'Cera de soya en vaso de vidrio ámbar.' },
  { name: 'Taza de Cerámica', category: 'cocina', brand: 'Casa Brote', price: 189, images: ['p-mug', 'p-mug-b'], option: ['Esmalte', { Crema: 189, Terracota: 189 }], stocks: { Crema: 15, Terracota: 9 }, text: 'Taza de 350 ml apta para lavavajillas.' },
  { name: 'Hervidor de Acero', category: 'cocina', price: 1150, compare: 1390, images: ['p-kettle'], stock: 3, text: 'Acero inoxidable con base de 1.7 litros.' },
  { name: 'Tabla de Madera', category: 'cocina', price: 450, images: ['p-board'], stock: 9, text: 'Madera de parota con canal para jugos.' },
  { name: 'Gorro Tejido', category: 'moda', price: 290, images: ['p-beanie'], option: ['Color', { Avena: 290, Verde: 290 }], stocks: { Avena: 6, Verde: 0 }, text: 'Tejido de punto con doblez.' },
  { name: 'Cartera de Piel', category: 'moda', brand: 'Taller Sur', price: 690, images: ['p-wallet'], stock: 8, text: 'Piel curtida al vegetal con seis ranuras.' },
  { name: 'Lentes de Sol Costa', category: 'moda', brand: 'Taller Sur', price: 980, compare: 1200, images: ['p-sunglasses'], stock: 4, text: 'Armazón de acetato con protección UV400.' },
  { name: 'Perfume Jardín', category: 'belleza', brand: 'Flora', price: 1290, images: ['p-perfume'], stock: 6, text: 'Notas de jazmín, bergamota y cedro.' },
  { name: 'Sérum Facial', category: 'belleza', brand: 'Flora', price: 540, compare: 600, images: ['p-serum'], stock: 0, text: 'Sérum ligero con niacinamida.' },
  { name: 'Crema Hidratante', category: 'belleza', brand: 'Flora', price: 380, images: ['p-cream'], stock: 12, text: 'Crema de uso diario para todo tipo de piel.' },
  { name: 'Botella Térmica', category: 'deportes', price: 420, images: ['p-bottle'], option: ['Capacidad', { '500 ml': 420, '750 ml': 480 }], stocks: { '500 ml': 40, '750 ml': 40 }, text: 'Acero de doble pared: 24 horas frío.' },
  { name: 'Mancuernas Hexagonales', category: 'deportes', price: 890, images: ['p-dumbbell'], stock: 5, text: 'Par de mancuernas recubiertas de hule.' },
  { name: 'Tapete de Yoga', category: 'deportes', price: 650, compare: 790, images: ['p-yogamat'], stock: 7, text: 'Tapete antiderrapante de 6 mm.' },
  { name: 'Plato de Cerámica para Mascota', category: 'mascotas', price: 260, images: ['p-petbowl'], stock: 10, text: 'Plato pesado que no se voltea.' },
  { name: 'Cama Redonda', category: 'mascotas', price: 990, images: ['p-petbed'], stock: 2, text: 'Cama acolchada con funda lavable.' },
  { name: 'Bloques de Madera', category: 'ninos', price: 520, images: ['p-blocks'], stock: 8, text: 'Treinta bloques de madera con pintura no tóxica.' },
  { name: 'Aros Apilables', category: 'ninos', price: 310, compare: 360, images: ['p-rings'], stock: 6, text: 'Juego de aros de madera para apilar.' },
]
const ON_SALE = SPECS.filter((s) => s.compare).map((s) => s.name)
const slugify = (s) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

async function seedCatalog() {
  const categories = {}
  const existing = await call('GET', '/catalog/categories')
  for (const [i, [slug, name]] of CATEGORIES.entries()) categories[slug] = (existing.find?.((c) => c.slug === slug)) ?? await call('POST', '/catalog/categories', { name, slug, position: i })
  const photos = {}
  for (const file of [...new Set(SPECS.flatMap((s) => s.images))]) photos[file] = await upload(file)
  const products = []
  for (const spec of SPECS) {
    const found = await call('GET', `/catalog/products?limit=100&search=${encodeURIComponent(spec.name)}`)
    for (const old of (found.items ?? found.data ?? found).filter((p) => p.name === spec.name)) await call('DELETE', `/catalog/products/${old.id}`)
    const images = spec.images.map((f) => photos[f])
    const row = await call('POST', '/catalog/products', { name: spec.name, slug: `${slugify(spec.name)}-${stamp}`, description: `${spec.text} Producto de demostración del laboratorio: no se vende ni se cobra.`, product_type: spec.option ? 'VARIABLE' : 'SIMPLE', price: spec.price, ...(spec.compare && { compare_price: spec.compare }), sku: `MN-${slugify(spec.name)}-${stamp}`, currency: 'MXN', published: true, cover_asset_id: images[0], images, track_stock: true, category_id: categories[spec.category].id })
    if (spec.option) {
      const [optionName, prices] = spec.option
      await call('POST', `/catalog/products/${row.id}/options`, { name: optionName, values: Object.keys(prices) })
      for (const [value, price] of Object.entries(prices)) {
        const variant = await call('POST', `/catalog/products/${row.id}/variants`, { option_values: { [optionName]: value }, price })
        if (spec.stocks[value]) await call('POST', `/catalog/products/${row.id}/stock-movements`, { variantId: variant.id, outletId: null, quantityDelta: String(spec.stocks[value]), reason: 'Existencia de laboratorio' })
      }
    } else if (spec.stock) await call('POST', `/catalog/products/${row.id}/stock-movements`, { variantId: null, outletId: null, quantityDelta: String(spec.stock), reason: 'Existencia de laboratorio' })
    products.push({ id: row.id, name: row.name, slug: row.slug, category: spec.category })
  }
  // The ERP sets a product's brand through the catalog import (Marca column, matched by SKU); the product form has none.
  const csv = ['SKU,Nombre,Marca', ...SPECS.filter((s) => s.brand).map((s) => `MN-${slugify(s.name)}-${stamp},"${s.name}","${s.brand}"`)].join('\n')
  const form = new FormData(); form.set('file', new File([csv], 'marcas.csv', { type: 'text/csv' }))
  const imported = await fetch(`${lab.urls.api}/catalog/import/apply`, { method: 'POST', headers: headers(), body: form })
  const report = await imported.json().catch(() => ({})); assert.ok(imported.ok, `brand import: ${imported.status} ${JSON.stringify(report).slice(0, 300)}`)
  return { products, photos }
}

// ---------------------------------------------------------------------------------------------------------------------
// PHASE build
// ---------------------------------------------------------------------------------------------------------------------
async function build() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'es-MX', ignoreHTTPSErrors: true, reducedMotion: 'reduce' })
  await context.addInitScript((company) => localStorage.setItem('runly-active-company', company), lab.company)
  context.setDefaultTimeout(25000)
  const page = await context.newPage(); watch(page); lastPage = page
  const shot = (name, full = false) => page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: full })
  const site = { pages: {} }
  let catalog

  await step('seed: 22 products in 8 categories (brands, discounts, sold out, options with partial stock)', async () => { catalog = await seedCatalog(); return { products: catalog.products.length } })

  await page.goto(`${lab.urls.web}/app/login`)
  await page.locator('#identifier').fill(lab.admin.email); await page.locator('#password').fill(lab.admin.password)
  await page.getByRole('button', { name: /^(Acceder al sistema|Iniciar sesión)$/ }).click(); await page.waitForURL((url) => !url.pathname.includes('/login'))

  const draftOf = (path) => call('GET', `/website/sites/${site.siteId}/pages/${site.pages[path]}/draft`)
  await step('wizard: Sitio con Catálogo, choose Mercado Next, all 16 pages', async () => {
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/new`)
    await page.getByRole('radio', { name: /^Sitio con Catálogo/ }).click()
    await page.getByRole('button', { name: 'Siguiente', exact: true }).click()
    await page.getByLabel('Nombre del sitio').fill(BRAND)
    await page.getByRole('button', { name: 'Siguiente', exact: true }).last().click()
    const card = page.getByRole('button', { name: 'Previsualizar plantilla Mercado · General Commerce' })
    await card.waitFor(); await card.scrollIntoViewIfNeeded()
    const cover = card.locator('img').first()
    await cover.evaluate((img) => img.decode()).catch(() => {})
    const coverSize = await cover.evaluate((img) => ({ w: img.naturalWidth, src: img.getAttribute('src') }))
    assert.ok(coverSize.w >= 800 && /mercado\/cover\.webp$/.test(coverSize.src), `the Mercado card shows its real preview before install: ${JSON.stringify(coverSize)}`)
    await shot('wizard-template-cards')
    await card.click()
    await page.getByText('Páginas a incluir').waitFor(); await shot('wizard-mercado-pages')
    await page.getByRole('button', { name: 'Crear con 16 páginas' }).click()
    await page.waitForURL((url) => /\/sites\/[0-9a-f-]{36}\/overview/.test(url.pathname), { timeout: 180000 })
    site.siteId = page.url().match(/sites\/([0-9a-f-]{36})/)[1]
    const pages = await call('GET', `/website/sites/${site.siteId}/pages`)
    for (const row of pages.items ?? pages) site.pages[row.routePath] = row.id
    assert.deepEqual(Object.keys(site.pages).sort(), [...PAGES].sort())
    const designs = await call('GET', `/website/sites/${site.siteId}/compositions`)
    const names = (designs.items ?? designs).map((d) => d.name)
    assert.equal(names.filter((n) => n.startsWith('Mercado · ')).length, 15, `saved designs: ${names.join(', ')}`)
    const { components } = await call('GET', `/website/sites/${site.siteId}/components`)
    assert.deepEqual(Object.keys(components).sort(), ['mercado-announcement', 'mercado-footer', 'mercado-footer-compact', 'mercado-header', 'mercado-services', 'mercado-shop-bar'])
    for (const path of PAGES) {
      const draft = await draftOf(path)
      assert.deepEqual(draft.issues, [], `${path}: the editor reports no draft issue (synced components expand before the block check)`)
      const blocks = Object.values(draft.document.blocks)
      assert.ok(!blocks.some((b) => b.type === 'NavbarBlock'), `${path} carries no header copy`)
      assert.ok(blocks.some((b) => b.type === 'ComponentRefBlock' && b.props.componentId === 'mercado-header'), `${path} references the header`)
    }
    const json = JSON.stringify([(await draftOf('/')).document, components])
    assert.ok(!json.includes('/website-templates/'), 'packaged images became company files')
    assert.ok(json.includes(`"brand":"${BRAND}"`), 'the navbar carries the wizard name')
    assert.ok(!/\{\{brand\}\}|"brand":"Brote"/.test(json), 'no template brand or raw token survives')
    return { siteId: site.siteId, pages: Object.keys(site.pages).length, designs: names.length, components: Object.keys(components) }
  })

  await step('site: address, store settings (simulated Stripe), coupon, delivery, catalog selection', async () => {
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/domains`)
    const slug = `brote-${stamp}`
    await page.getByLabel('Nombre de la dirección').fill(slug)
    await page.getByText('Ese nombre está disponible.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Reservar dirección', exact: true }).click()
    await page.getByText(`${slug}.sites.localhost`, { exact: true }).first().waitFor()
    site.hostname = `${slug}.sites.localhost`
    const webhookSecret = readFileSync(`${privateDir}/whsec.txt`, 'utf8').trim()
    await call('PATCH', `/website/site/${site.siteId}`, { stripePublishableKey: 'pk_test_lab_simulator_only', stripeSecretKey: 'sk_test_lab_simulator_only' })
    await call('PUT', `/website/sites/${site.siteId}/commerce/settings`, { reservationMinutes: 30, pickupEnabled: false, supportEnabled: true, bookingPageIds: [], stockOutletId: null, liveEnabled: false, webhookSecret })
    await call('PUT', `/website/sites/${site.siteId}/account-settings`, { enabled: true, allowSignup: true, requireEmailVerification: false, sessionDays: 30 })
    await call('POST', `/website/sites/${site.siteId}/commerce/coupons`, { code: 'BROTE10', kind: 'percent', value: 10, active: true })
    await call('POST', `/website/sites/${site.siteId}/commerce/shipping-methods`, { name: 'Envío estándar', kind: 'delivery', price: 99, freeOver: null, position: 0, active: true })
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/catalog`)
    for (const product of catalog.products) {
      await page.getByPlaceholder('Buscar producto…').fill(product.name)
      const row = page.getByRole('row').filter({ hasText: product.name }).first()
      await row.getByRole('button', { name: 'Mostrar en este sitio' }).click()
      await row.getByRole('button', { name: 'Mostrar en este sitio' }).waitFor({ state: 'detached' })
    }
    await page.getByPlaceholder('Buscar producto…').fill(''); await shot('erp-catalog-selection')
    return { hostname: site.hostname }
  })

  // ---- Editor ----
  const editorReady = () => page.locator('[data-block-id]').first().waitFor({ timeout: 90000 })
  const openEditor = async (path) => { await page.goto(`${lab.urls.web}/app/editor/sites/${site.siteId}/pages/${site.pages[path]}`); await editorReady() }
  const pick = async (id) => { await page.locator(`[data-block-id="${id}"] > .atlas-wb-block__select`).evaluate((node) => { node.click(); node.focus() }); await page.waitForFunction((id) => document.querySelector(`[data-block-id="${id}"]`)?.dataset.selected === 'true', id) }
  const category = async (name) => { const button = page.locator('.atlas-wb-props').getByRole('button', { name, exact: true }); if (await button.count() && await button.getAttribute('aria-expanded') === 'false') await button.click() }
  const leftTab = (name) => page.locator('button, [role="tab"]', { hasText: name }).first().click()
  const save = async (path) => {
    const pending = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/draft') && r.status() === 200, { timeout: 30000 })
    await page.getByRole('button', { name: 'Guardar borrador', exact: true }).click(); await pending
    return draftOf(path)
  }
  const named = (draft, name) => Object.values(draft.document.blocks).find((b) => b.name === name)
  const mainOrder = (draft) => draft.document.regions.main.children

  await step('editor: layers, inline text, image replacement, animation, section order; save, close, reopen', async () => {
    await openEditor('/')
    assert.equal(await page.getByText('Bloques desconocidos', { exact: true }).count(), 0, 'no unknown-blocks warning on a template page')
    await shot('editor-home-desktop')
    await leftTab('Capas'); await page.waitForTimeout(400); await shot('editor-home-layers')
    for (const name of ['Portada bento', 'Categorías visuales', 'Banner asimétrico', 'Promociones dobles']) await page.getByText(name, { exact: true }).first().waitFor({ state: 'attached' })
    let draft = await draftOf('/')
    const title = Object.values(draft.document.blocks).find((b) => b.type === 'TextElementBlock' && b.props.tag === 'h1')
    const node = page.locator(`[data-block-id="${title.id}"] [data-atlas-inline-prop]`).first()
    await node.dblclick(); await page.keyboard.press('Control+A'); await page.keyboard.insertText('Lo de cada día, a un clic.'); await node.evaluate((el) => el.blur())
    await pick(title.id); await category('Animaciones')
    await page.locator('.atlas-wb-field', { has: page.getByText('Animación de entrada', { exact: true }) }).locator('select').first().selectOption('blur-in')
    const heroImage = Object.values(draft.document.blocks).find((b) => b.type === 'ImageElementBlock' && /^file:/.test(b.props.src ?? ''))
    await pick(heroImage.id); await category('Contenido'); await page.getByRole('button', { name: 'Abrir selector de medios' }).first().click()
    await page.getByRole('tab', { name: 'Subir', exact: true }).click()
    await page.locator('.atlas-wb-media-modal input[type="file"]').setInputFiles('scripts/fixtures/website-mercado/p-speaker.webp')
    await page.locator('.atlas-wb-media-modal').waitFor({ state: 'detached', timeout: 60000 })
    const duo = named(draft, 'Promociones dobles'), before = mainOrder(draft).indexOf(duo.id)
    await pick(duo.id); await page.getByRole('button', { name: 'Subir', exact: true }).first().click()
    draft = await save('/')
    assert.equal(draft.document.blocks[title.id].props.text, 'Lo de cada día, a un clic.')
    assert.equal(draft.document.blocks[title.id].props._animation?.preset, 'blur-in')
    assert.notEqual(draft.document.blocks[heroImage.id].props.src, heroImage.props.src, 'the image was replaced')
    assert.match(draft.document.blocks[heroImage.id].props.src, /^file:/)
    assert.equal(mainOrder(draft).indexOf(duo.id), before - 1, 'the section moved up one place')
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/pages`); await page.waitForTimeout(800)
    await openEditor('/')
    await page.locator(`[data-block-id="${title.id}"]`, { hasText: 'Lo de cada día, a un clic.' }).waitFor()
    await shot('editor-home-after-edit')
    for (const [device, name] of [['Tableta', 'tablet'], ['Móvil', 'phone']]) {
      const radio = page.getByRole('radio', { name: device, exact: true })
      if (await radio.isVisible().catch(() => false)) { await radio.click(); await page.waitForTimeout(500); await shot(`editor-home-${name}`) }
    }
    await page.getByRole('radio', { name: 'Escritorio', exact: true }).click().catch(() => {})
    return { title: title.id, moved: duo.id }
  })

  await step('editor: saved Mercado designs (card family) insert as editable blocks', async () => {
    await openEditor('/nosotros')
    await leftTab('Mis diseños'); await page.waitForTimeout(400); await shot('editor-saved-designs')
    const original = (await draftOf('/nosotros')).document, before = Object.keys(original.blocks).length
    const hidden = (doc) => JSON.stringify(doc).split('"mobileVisibility":"collapsed"').length
    const shown = await page.locator('[data-block-id]').count()
    await page.getByRole('button', { name: /^Insertar Mercado · Colección con tarjeta promocional/ }).first().click()
    // The promo card hides its options line on phones, so the editor asks how to keep that visibility.
    await page.getByRole('group', { name: 'Visibilidad del diseño guardado' }).getByRole('button', { name: 'Conservar visibilidad e insertar' }).click()
    await page.waitForFunction((n) => document.querySelectorAll('[data-block-id]').length > n, shown)
    const draft = await save('/nosotros')
    assert.ok(Object.keys(draft.document.blocks).length > before, 'the design added blocks')
    assert.ok(Object.values(draft.document.blocks).some((b) => b.type === 'ProductCollectionBlock'), 'a live product collection was inserted')
    assert.ok(hidden(draft.document) > hidden(original), 'the inserted card keeps its phone visibility')
    await shot('editor-saved-design-inserted')
    return { added: Object.keys(draft.document.blocks).length - before }
  })

  await step('editor: the product page and collections keep their catalog bindings', async () => {
    await openEditor('/producto'); await page.waitForTimeout(1200); await shot('editor-product')
    const blocks = Object.values((await draftOf('/producto')).document.blocks)
    for (const type of ['ProductDetailTemplateBlock', 'ProductGalleryBlock', 'ProductVariantPickerBlock', 'ProductQuantityBlock', 'FavoriteToggleBlock', 'RelatedProductsBlock']) assert.ok(blocks.some((b) => b.type === type), type)
    const fields = new Set(blocks.map((b) => b.props._bind?.field).filter(Boolean))
    for (const field of ['title', 'brand', 'price', 'compareAtPrice', 'discount', 'availability', 'description', 'addToCart']) assert.ok(fields.has(field), `binding ${field}`)
    await openEditor('/catalogo'); await page.getByText(/Vista previa con \d+ registros? reales?/).first().waitFor({ timeout: 30000 }); await shot('editor-catalog-real-preview')
    return { bindings: [...fields].sort() }
  })

  const textColorField = async () => {
    for (const name of ['Apariencia', 'Tipografía']) { await category(name); const field = page.getByLabel('Color del texto (hexadecimal)').first(); if (await field.count()) return field }
    throw Error('text color field not found')
  }
  await step('editor: an element keeps its own color; a theme swatch links another to the theme', async () => {
    await openEditor('/nosotros')
    let draft = await draftOf('/nosotros')
    const texts = Object.values(draft.document.blocks).filter((b) => b.type === 'TextElementBlock')
    const own = texts.find((b) => b.props.tag === 'h1'), linked = texts.find((b) => b.id !== own.id && !b.props._bind && (b.props.tag ?? 'p') === 'p')
    await pick(own.id); await (await textColorField()).fill('#7A1F2B')
    await pick(linked.id); await textColorField()
    await page.getByRole('group', { name: 'Colores del tema para Color del texto' }).first().getByRole('button', { name: 'Tema: accent' }).click()
    await page.getByTestId('color-theme-ref').first().waitFor(); await shot('editor-color-theme-link')
    draft = await save('/nosotros')
    assert.equal(draft.document.blocks[own.id].props.textColor, '#7A1F2B')
    assert.match(draft.document.blocks[linked.id].props.textColor, /^var\(--atlas-color-accent/)
    return { own: own.id, linked: linked.id }
  })

  await step('theme: a global accent change and a heading font change reach every page', async () => {
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/appearance`)
    await page.getByText('Acento', { exact: true }).first().waitFor(); await shot('erp-appearance-before')
    await page.getByText('Texto sobre el principal', { exact: true }).waitFor()
    await page.locator('div.rounded-lg', { has: page.getByText('Acento', { exact: true }) }).locator('input[type="text"]').first().fill('#1F6F8B')
    await page.getByRole('button', { name: 'Guardar tema' }).click(); await page.getByText('Tema guardado').first().waitFor()
    await shot('erp-appearance-after')
    await page.getByRole('tab', { name: 'Tipografía' }).or(page.getByRole('button', { name: 'Tipografía', exact: true })).first().click()
    await page.getByLabel('Fuente de títulos').click()
    await page.getByRole('option', { name: /Montserrat/ }).first().click()
    await page.getByRole('button', { name: 'Guardar tema' }).click(); await page.getByText('Tema guardado').first().waitFor()
    await shot('erp-typography-after')
    const themes = await call('GET', `/website/themes?siteId=${site.siteId}`)
    const theme = await call('GET', `/website/themes/${(themes.items ?? themes)[0].id}`)
    assert.equal(theme.tokens.color.accent, '#1F6F8B'); assert.match(theme.tokens.font.heading, /Montserrat/); assert.match(theme.tokens.font.sans, /Inter/)
    return { accent: theme.tokens.color.accent, heading: theme.tokens.font.heading }
  })

  const publishSaved = async () => {
    await openEditor('/')
    await page.getByRole('button', { name: 'Publicar lo guardado', exact: true }).click()
    const dialog = page.getByRole('dialog').last()
    await dialog.getByRole('button', { name: 'Preparar publicación', exact: true }).click()
    await dialog.getByRole('button', { name: 'Activar versión', exact: true }).click({ timeout: 180000 })
    await dialog.getByRole('button', { name: 'Listo', exact: true }).waitFor({ timeout: 120000 })
    await dialog.getByRole('button', { name: 'Listo', exact: true }).click()
    const row = await call('GET', `/website/sites/${site.siteId}`)
    const release = await call('GET', `/website/sites/${site.siteId}/releases/${row.activeReleaseId}`)
    assert.equal(release.manifest.runtime.rendererVersion, process.env.MERCADO_EXPECT_RENDERER ?? '0.15.0')
    return release
  }
  await step('publish: prepare and activate the release', async () => { const release = await publishSaved(); site.releaseId = release.id; return { releaseId: release.id } })

  const origin = `http://${site.hostname}:${publicPort}`
  const publicText = async (path, selector) => { const view = await context.newPage(); try { await view.goto(`${origin}${path}`); await view.locator('[data-atlas-page]').first().waitFor(); return await view.locator(selector).first().innerText() } finally { await view.close() } }
  const refOf = (draft, id) => Object.values(draft.document.blocks).find((b) => b.type === 'ComponentRefBlock' && b.props.componentId === id)
  const editComponent = async (path, id, change) => {
    await openEditor(path)
    await pick(refOf(await draftOf(path), id).id)
    await page.getByRole('button', { name: 'Editar componente', exact: true }).click()
    await page.getByRole('region', { name: 'Edición de componente' }).waitFor()
    await change()
    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith('/components') && r.status() === 200, { timeout: 30000 })
    await page.getByRole('button', { name: 'Guardar componente', exact: true }).click(); await saved
  }
  const ANNOUNCE = '#FFE8A3'
  await step('global: a menu item and the promo bar color change once, in Componentes; drafts follow, the public site waits', async () => {
    await editComponent('/nosotros', 'mercado-header', async () => {
      const root = await page.locator('[data-block-id]').first().getAttribute('data-block-id'); await pick(root); await category('Contenido')
      const links = page.getByLabel(/^Enlace \| \/ruta/).first()
      await links.fill((await links.inputValue()).replace('Ayuda | /ayuda', 'Soporte | /ayuda'))
      await shot('global-header-editing')
    })
    await editComponent('/nosotros', 'mercado-announcement', async () => {
      const ids = await page.locator('[data-block-id]').evaluateAll((nodes) => nodes.map((n) => n.dataset.blockId)); await pick(ids[1])
      await (await textColorField()).fill(ANNOUNCE)
    })
    const { components } = await call('GET', `/website/sites/${site.siteId}/components`)
    assert.match(JSON.stringify(components['mercado-header']), /Soporte \| \/ayuda/)
    assert.match(JSON.stringify(components['mercado-announcement']), new RegExp(ANNOUNCE))
    for (const path of PAGES) assert.ok(!JSON.stringify((await draftOf(path)).document).includes('Soporte |'), `${path} holds no copy`)
    assert.ok(!(await publicText('/catalogo', 'nav')).includes('Soporte'), 'the public site keeps the published menu until the next publication')
    return { header: 'Ayuda -> Soporte', announcementColor: ANNOUNCE }
  })

  await step('page: one page hides the promo bar and swaps the footer; another overrides only its own promo text', async () => {
    await openEditor('/contacto')
    let draft = await draftOf('/contacto')
    await pick(refOf(draft, 'mercado-announcement').id); await page.keyboard.press('Delete')
    await pick(refOf(draft, 'mercado-footer').id)
    await page.getByRole('combobox', { name: 'Sustituir por' }).selectOption('mercado-footer-compact'); await shot('global-replace-footer')
    draft = await save('/contacto')
    assert.equal(refOf(draft, 'mercado-announcement'), undefined); assert.ok(refOf(draft, 'mercado-footer-compact')); assert.equal(refOf(draft, 'mercado-footer'), undefined)
    await openEditor('/nosotros')
    await pick(refOf(await draftOf('/nosotros'), 'mercado-announcement').id)
    const field = page.locator('[aria-label^="Componente "] input, [aria-label^="Componente "] textarea').first()
    await field.fill('Solo en Nosotros: conoce nuestra tienda'); await shot('global-override')
    draft = await save('/nosotros')
    assert.ok(JSON.stringify(refOf(draft, 'mercado-announcement').props.overrides).includes('Solo en Nosotros'))
    const { components } = await call('GET', `/website/sites/${site.siteId}/components`)
    assert.ok(!JSON.stringify(components).includes('Solo en Nosotros'), 'a page override never changes the definition')
    return { contacto: ['no promo bar', 'mercado-footer-compact'], nosotros: 'promo bar override' }
  })

  await step('publish v2, then restore v1 and reactivate v2: each version keeps its own header', async () => {
    const v2 = await publishSaved()
    assert.match(await publicText('/catalogo', 'nav'), /Soporte/)
    const backTo = async (label) => {
      await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/publishing`)
      await page.getByRole('button', { name: 'Volver a esta versión' }).first().click()
      await page.getByRole('dialog').getByRole('button', { name: 'Volver a esta versión' }).click()
      await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 60000 }); await shot(`global-rollback-${label}`)
    }
    await backTo('v1')
    assert.equal((await call('GET', `/website/sites/${site.siteId}`)).activeReleaseId, site.releaseId)
    const restored = await publicText('/catalogo', 'nav')
    assert.ok(restored.includes('Ayuda') && !restored.includes('Soporte'), 'v1 keeps the menu it was published with')
    await backTo('v2')
    assert.equal((await call('GET', `/website/sites/${site.siteId}`)).activeReleaseId, v2.id)
    assert.match(await publicText('/catalogo', 'nav'), /Soporte/)
    return { v1: site.releaseId, v2: v2.id }
  })

  // After the last publish: a throwaway page whose reference points at a component the site lacks is a legitimate warning.
  await step('editor: a reference to a missing component is reported as such (not as unknown blocks)', async () => {
    const created = await call('POST', `/website/sites/${site.siteId}/pages`, { title: 'Prueba de componente', slug: `prueba-${stamp}`, routePath: `/prueba-${stamp}` })
    try {
      const document = structuredClone((await draftOf('/terminos')).document)
      const ref = Object.values(document.blocks).find((b) => b.type === 'ComponentRefBlock')
      ref.props = { ...ref.props, componentId: 'mercado-ghost' }
      const fresh = await call('GET', `/website/sites/${site.siteId}/pages/${created.id}/draft`)
      await call('PUT', `/website/sites/${site.siteId}/pages/${created.id}/draft`, { document, expectedRevision: fresh.revision })
      const issues = (await call('GET', `/website/sites/${site.siteId}/pages/${created.id}/draft`)).issues
      assert.deepEqual(issues, ['component_unresolved'])
      await page.goto(`${lab.urls.web}/app/editor/sites/${site.siteId}/pages/${created.id}`)
      await page.getByText('Componente no disponible', { exact: true }).waitFor({ timeout: 90000 })
      assert.equal(await page.getByText('Bloques desconocidos', { exact: true }).count(), 0)
      await shot('editor-component-unresolved')
      return { issues }
    } finally { await call('DELETE', `/website/pages/${created.id}`).catch(() => {}) }
  })

  writeFileSync(siteFile, JSON.stringify({ ...site, products: catalog?.products ?? [] }, null, 2))
  await context.close()
}

// ---------------------------------------------------------------------------------------------------------------------
// PHASE visit
// ---------------------------------------------------------------------------------------------------------------------
async function visit() {
  const site = JSON.parse(readFileSync(siteFile, 'utf8'))
  const origin = `http://${site.hostname}:${publicPort}`
  const bySlug = (name) => site.products.find((p) => p.name === name).slug
  const newVisitor = async (width, extra = {}) => {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : width < 1000 ? 1112 : 1000 }, locale: 'es-MX', ignoreHTTPSErrors: true, ...extra })
    const page = await ctx.newPage(); watch(page); lastPage = page
    const consoleErrors = []
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 401/.test(m.text())) consoleErrors.push(m.text().slice(0, 200)) })
    return { ctx, page, consoleErrors }
  }
  const scrollThrough = (page) => page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 350) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)) } scrollTo(0, 0) })
  const settle = async (page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.evaluate(() => document.fonts.ready); await scrollThrough(page); await page.waitForTimeout(1200) }
  const shown = (locator) => locator.evaluate((el) => { let o = 1; for (let n = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); const r = el.getBoundingClientRect(); return o > 0.98 && r.width > 0 && r.height > 0 })
  const cardNames = (page) => page.locator('[data-atlas-page] li h3').allInnerTexts()
  const query = { '/producto': `?p=${encodeURIComponent(bySlug('Reloj Inteligente Pulso'))}`, }

  for (const width of [390, 834, 1440]) {
    await step(`visitor ${width}: all 16 pages render, no overflow, no console errors`, async () => {
      const { ctx, page, consoleErrors } = await newVisitor(width)
      const timings = {}
      for (const path of PAGES) {
        const t = Date.now()
        const response = await page.goto(`${origin}${path}${query[path] ?? ''}`); assert.equal(response.status(), 200, path)
        await page.locator('[data-atlas-page]').first().waitFor(); timings[path] = Date.now() - t
        await settle(page)
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        assert.ok(overflow <= 1, `${path} @${width} overflows by ${overflow}px`)
        await page.screenshot({ path: resolve(shots, `${path === '/' ? 'inicio' : path.slice(1)}-${width}.png`), fullPage: true })
      }
      await ctx.close()
      assert.deepEqual(consoleErrors, [], consoleErrors.join(' | '))
      return { timings }
    })
  }

  await step('phone 390: header search works (type, send, results), categories and cart one tap away; touch targets; the category rail scrolls inside itself', async () => {
    const { ctx, page } = await newVisitor(390, { hasTouch: true, isMobile: engine === 'chromium' })
    await page.goto(`${origin}/`); await settle(page)
    const fold = await page.evaluate(() => {
      const visible = (el) => { const r = el.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight) || getComputedStyle(el).visibility !== 'visible') return false; const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return Boolean(hit && (hit === el || el.contains(hit) || hit.closest('a') === el)) }
      const links = [...document.querySelectorAll('[data-atlas-page] a, [data-atlas-page] button')]
      const search = [...document.querySelectorAll('[data-atlas-page] form[role="search"][action="/buscar"] input[name="q"]')].find(visible)
      const cart = links.find((a) => a.getAttribute('href') === '/carrito' && visible(a))
      // WCAG 2.2 SC 2.5.8: a target under 24x24 passes when a 24 px circle on its center touches no other target (nor another small target's circle).
      const targets = links.filter((a) => { const r = a.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(a).visibility !== 'hidden' }).map((a) => ({ a, r: a.getBoundingClientRect() }))
      const center = ({ r }) => [r.left + r.width / 2, r.top + r.height / 2]
      const isSmall = ({ r }) => r.width < 24 || r.height < 24
      const gap = ([x, y], { r }) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom))
      const small = targets.filter((t) => isSmall(t) && t.a.textContent.trim() && targets.some((o) => o.a !== t.a && !o.a.contains(t.a) && !t.a.contains(o.a) && (gap(center(t), o) < 12 || (isSmall(o) && Math.hypot(center(t)[0] - center(o)[0], center(t)[1] - center(o)[1]) < 24))))
        .map(({ a, r }) => `${a.textContent.trim().slice(0, 24)} ${Math.round(r.width)}x${Math.round(r.height)}`)
      return { search: Boolean(search), cart: Boolean(cart), small }
    })
    assert.ok(fold.search, 'the search field is visible above the fold')
    assert.ok(fold.cart, 'the cart is visible in the header without opening the menu')
    assert.deepEqual(fold.small, [], `touch targets under 24 px without WCAG spacing: ${JSON.stringify(fold.small)}`)
    const rail = await page.evaluate(() => { const chip = [...document.querySelectorAll('[data-atlas-page] a')].find((a) => a.getAttribute('href') === '/catalogo?category=ninos'); let n = chip; while (n && !(n.scrollWidth > n.clientWidth + 4 && ['auto', 'scroll'].includes(getComputedStyle(n).overflowX))) n = n.parentElement; return Boolean(n) })
    assert.ok(rail, 'the category chips scroll sideways inside their own rail')
    const squeezed = await page.evaluate(() => { const chips = ['tecnologia', 'hogar', 'cocina', 'moda', 'belleza', 'deportes', 'mascotas', 'ninos'].map((c) => `/catalogo?category=${c}`).map((h) => [...document.querySelectorAll(`[data-atlas-page] a[href="${h}"]`)].find((a) => a.closest('[style*="overflow"]') && a.getBoundingClientRect().height < 60)).filter(Boolean); return chips.filter((a, i) => a.scrollWidth > a.clientWidth + 1 || (i && a.getBoundingClientRect().left < chips[i - 1].getBoundingClientRect().right)).map((a) => a.textContent.trim()) })
    assert.deepEqual(squeezed, [], 'no category chip is squeezed under its label or overlaps the previous one')
    await page.screenshot({ path: resolve(shots, 'mobile-home-fold-390.png') })
    // The header search is a real form: type, send with the keyboard's search key, land on the results.
    const header = page.locator('form[role="search"][action="/buscar"] input[name="q"]:visible').first()
    await header.tap(); await header.fill('taza'); await header.press('Enter')
    await page.waitForURL((u) => u.pathname === '/buscar' && u.searchParams.get('q') === 'taza', { waitUntil: 'commit' })
    await page.getByText('Taza de Cerámica').first().waitFor(); await settle(page)
    assert.deepEqual(await cardNames(page), ['Taza de Cerámica'])
    assert.equal(await page.locator('form[role="search"][action="/buscar"] input[name="q"]:visible').first().inputValue(), 'taza', 'the header field shows the query being viewed')
    await page.screenshot({ path: resolve(shots, 'flow-search-taza-390.png'), fullPage: true })
    await ctx.close()
  })

  await step('desktop 1440: the header search sends any query to the results page and the list answers it', async () => {
    const { ctx, page } = await newVisitor(1440)
    await page.goto(`${origin}/nosotros`); await page.locator('[data-atlas-page]').first().waitFor()
    const header = page.locator('form[role="search"][action="/buscar"] input[name="q"]:visible').first()
    await header.fill('bocina'); await header.press('Enter')
    await page.waitForURL((u) => u.pathname === '/buscar' && u.searchParams.get('q') === 'bocina', { waitUntil: 'commit' })
    await page.getByText('Bocina Inteligente Nube').first().waitFor(); await settle(page)
    assert.deepEqual(await cardNames(page), ['Bocina Inteligente Nube'])
    await page.screenshot({ path: resolve(shots, 'flow-header-search-1440.png') })
    await ctx.close()
  })

  await step('global compositions: the published header, promo bar and footers on every page (SSR and browser)', async () => {
    const { ctx, page } = await newVisitor(1440)
    const quiet = ['/contacto', '/gracias']
    for (const path of PAGES) {
      const response = await page.goto(`${origin}${path}${query[path] ?? ''}`), html = await response.text()
      assert.match(html, /Soporte/, `${path}: SSR header`)
      await page.locator('[data-atlas-page]').first().waitFor()
      assert.match(await page.locator('nav').first().innerText(), /Soporte/, `${path}: menu`)
      const bar = page.getByText(/Texto de ejemplo: anuncia|Solo en Nosotros/i).first()
      if (quiet.includes(path)) assert.equal(await bar.count(), 0, `${path}: hides the promo bar`)
      else {
        assert.equal(await bar.evaluate((el) => getComputedStyle(el).color), 'rgb(255, 232, 163)', `${path}: promo bar color`)
        assert.equal(/Solo en Nosotros/i.test(await bar.innerText()), path === '/nosotros', `${path}: promo bar text`)
      }
      const text = await page.locator('[data-atlas-page]').first().innerText()
      assert.equal(/Mis pedidos/.test(text.slice(-700)), !quiet.includes(path), `${path}: ${quiet.includes(path) ? 'compact' : 'full'} footer`)
    }
    await ctx.close()
    return { pages: PAGES.length }
  })

  await step('visitor: home category tile → catalog filtered by the real category (only its products) → product page by the bound name', async () => {
    const { ctx, page } = await newVisitor(1440)
    await page.goto(`${origin}/`)
    await page.getByText('Lo de cada día, a un clic.').first().waitFor()
    const accent = await page.evaluate(() => getComputedStyle(document.querySelector('[data-atlas-page]') ?? document.documentElement).getPropertyValue('--atlas-color-accent').trim())
    assert.equal(accent.toLowerCase(), '#1f6f8b', 'the accent changed in Apariencia reaches the public site')
    await page.locator('a[href="/catalogo?category=tecnologia"]').filter({ hasText: /Ver Tecnología/ }).first().click()
    await page.waitForURL((u) => u.pathname === '/catalogo' && u.searchParams.get('category') === 'tecnologia')
    await page.getByText('Bocina Inteligente Nube').first().waitFor(); await settle(page)
    assert.deepEqual((await cardNames(page)).sort(), ['Audífonos Inalámbricos Brisa', 'Bocina Inteligente Nube', 'Reloj Inteligente Pulso'])
    const cards = page.locator('[data-atlas-page] li h3')
    for (let i = 0; i < await cards.count(); i++) assert.ok(await shown(cards.nth(i)), 'every product card is visible after load')
    await page.screenshot({ path: resolve(shots, 'flow-category-tecnologia-1440.png'), fullPage: true })
    await page.locator('[data-atlas-page] li h3 a', { hasText: 'Reloj Inteligente Pulso' }).click()
    await page.waitForURL((u) => u.pathname === '/producto' && /reloj-inteligente-pulso/.test(u.search))
    await ctx.close()
  })

  await step('visitor: cards tell the catalog truth (discount, sold out, options from-price) and filters work from the address', async () => {
    const { ctx, page } = await newVisitor(1440)
    await page.goto(`${origin}/catalogo?category=tecnologia`); await page.getByText('Bocina Inteligente Nube').first().waitFor(); await settle(page)
    const card = (name) => page.locator('[data-atlas-page] li').filter({ has: page.locator('h3', { hasText: name }) }).first()
    assert.equal(await card('Bocina Inteligente Nube').getByText(/^-17\s?%$/).count(), 1, 'discount computed from the catalog compare price')
    assert.equal(await card('Bocina Inteligente Nube').getByText(/2,?299/).count(), 1, 'compare price shown struck through')
    assert.equal(await card('Audífonos Inalámbricos Brisa').getByText('Agotado').count() > 0, true, 'a product without stock is sold out')
    assert.ok(await card('Audífonos Inalámbricos Brisa').getByRole('button', { name: /Agotado/ }).isDisabled(), 'and cannot be added')
    assert.equal(await card('Reloj Inteligente Pulso').getByText('Agotado').count(), 0, 'one stocked option keeps the product available')
    assert.equal(await card('Reloj Inteligente Pulso').getByText('Desde').count(), 1, 'products with options show their from-price')
    await page.screenshot({ path: resolve(shots, 'next-catalog-truth-1440.png'), fullPage: true })
    await page.goto(`${origin}/catalogo?stock=1`); await page.getByText('Bocina Inteligente Nube').first().waitFor()
    const available = await cardNames(page)
    assert.ok(!available.includes('Audífonos Inalámbricos Brisa') && !available.includes('Sérum Facial'), 'only available products')
    await page.goto(`${origin}/catalogo?category=cocina&sort=price-asc`); await page.getByText('Taza de Cerámica').first().waitFor()
    assert.deepEqual(await cardNames(page), ['Taza de Cerámica', 'Tabla de Madera', 'Hervidor de Acero'], 'sorted by price, lowest first')
    await page.goto(`${origin}/catalogo?brand=Flora`); await page.getByText('Perfume Jardín').first().waitFor()
    assert.deepEqual((await cardNames(page)).sort(), ['Crema Hidratante', 'Perfume Jardín', 'Sérum Facial'], 'brand filter')
    await page.getByRole('group', { name: 'Categorías' }).getByRole('button', { name: 'Hogar', exact: true }).click()
    await page.waitForURL((u) => u.searchParams.get('category') === 'hogar')
    await ctx.close()
  })

  await step('visitor: /ofertas opened directly lists only real discounts (the collection is set to offers); ?oferta=1 elsewhere adds a removable chip', async () => {
    const { ctx, page } = await newVisitor(1440)
    await page.goto(`${origin}/ofertas`); await page.getByText('Bocina Inteligente Nube').first().waitFor(); await settle(page)
    assert.deepEqual((await cardNames(page)).sort(), [...ON_SALE].sort(), 'exactly the products whose compare price is above the price, with no address parameter')
    assert.equal(await page.getByRole('button', { name: 'Solo ofertas ×' }).count(), 0, 'the offers page has no removable chip: the filter is its design')
    await page.screenshot({ path: resolve(shots, 'flow-offers-1440.png'), fullPage: true })
    await page.goto(`${origin}/`); await page.locator('a[href="/ofertas"]:visible').first().click()
    await page.waitForURL((u) => u.pathname === '/ofertas' && !u.search, { waitUntil: 'commit' }); await page.getByText('Bocina Inteligente Nube').first().waitFor(); await settle(page)
    assert.deepEqual((await cardNames(page)).sort(), [...ON_SALE].sort(), 'the template links reach the same list')
    await page.goto(`${origin}/catalogo?oferta=1`); await page.getByText('Bocina Inteligente Nube').first().waitFor(); await settle(page)
    assert.deepEqual((await cardNames(page)).sort(), [...ON_SALE].sort(), 'the address filter works on any collection')
    await page.getByRole('button', { name: 'Solo ofertas ×' }).click()
    await page.waitForURL((u) => !u.searchParams.has('oferta'))
    await page.getByText('Vela Aromática Ámbar').first().waitFor()
    await ctx.close()
    return { onSale: ON_SALE.length }
  })

  await step('visitor: theme colors and fonts reach the site; the element with its own color keeps it', async () => {
    const { ctx, page } = await newVisitor(1440)
    const fonts = []
    page.on('response', (r) => { if (r.url().includes('/public/website/fonts/')) fonts.push([new URL(r.url()).pathname.split('/').pop(), r.status()]) })
    await page.goto(`${origin}/nosotros`); await settle(page)
    const probe = await page.evaluate(() => {
      const root = document.querySelector('[data-atlas-page]'), h1 = root.querySelector('h1'), h2 = root.querySelector('h2')
      return { h1Color: getComputedStyle(h1).color, h2Font: getComputedStyle(h2).fontFamily, heading: document.fonts.check('700 40px "Montserrat"'), body: document.fonts.check('400 16px "Inter"'),
        colors: [...root.querySelectorAll('p, span, div')].filter((n) => n.childElementCount === 0 && n.textContent.trim()).map((n) => getComputedStyle(n).color) }
    })
    assert.equal(probe.h1Color, 'rgb(122, 31, 43)', 'the color picked for one element stays after the global accent change')
    assert.ok(probe.colors.includes('rgb(31, 111, 139)'), 'an element linked to the theme accent paints the new accent')
    assert.match(probe.h2Font, /Montserrat/)
    assert.ok(probe.heading && probe.body, 'heading and body web fonts loaded')
    assert.ok(fonts.length && fonts.every(([, s]) => s === 200), `web fonts from the site origin: ${JSON.stringify(fonts)}`)
    await page.screenshot({ path: resolve(shots, 'next-theme-nosotros-1440.png'), fullPage: true })
    await ctx.close()
    return { fonts: fonts.map(([f]) => f) }
  })

  await step('visitor (reduced motion): nothing keeps animating', async () => {
    const { ctx, page } = await newVisitor(1440, { reducedMotion: 'reduce' })
    await page.goto(`${origin}/`); await settle(page)
    const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getTiming?.().iterations ?? 1) === Infinity).length)
    assert.equal(running, 0)
    await ctx.close()
  })

  await step('categories: the catalog lists the company\'s real categories; no link of the site targets a missing page', async () => {
    const { ctx, page } = await newVisitor(1440)
    await page.goto(`${origin}/catalogo`); await page.locator('[data-atlas-page] li h3').first().waitFor(); await settle(page)
    const chips = (await page.locator('[data-atlas-page] [role="group"][aria-label="Categorías"] button').allInnerTexts()).map((t) => t.trim())
    assert.deepEqual(chips.filter((t) => t !== 'Todas').sort(), CATEGORIES.map(([, name]) => name).sort(), 'the catalog filter comes from the catalog categories, not from the template')
    await page.locator('[data-atlas-page] [role="group"][aria-label="Categorías"] button', { hasText: 'Mascotas' }).click()
    await page.waitForURL((u) => u.searchParams.get('category') === 'mascotas'); await settle(page)
    assert.deepEqual((await cardNames(page)).sort(), ['Cama Redonda', 'Plato de Cerámica para Mascota'])
    const broken = []
    for (const path of PAGES) {
      await page.goto(`${origin}${path}${query[path] ?? ''}`); await page.waitForLoadState('networkidle').catch(() => {})
      for (const href of await page.$$eval('a[href^="/"]', (links) => links.map((l) => l.getAttribute('href')))) if (!PAGES.includes(new URL(href, origin).pathname)) broken.push(`${path} → ${href}`)
    }
    assert.deepEqual([...new Set(broken)], [], 'every internal link targets a page of the site')
    await ctx.close()
    return { categories: chips.length - 1, pagesCrawled: PAGES.length }
  })

  await step('newsletter: an invalid address never shows a confirmation; a valid one is recorded in the site form before the honest message', async () => {
    const { ctx, page } = await newVisitor(1440)
    await page.goto(`${origin}/`); await page.getByText('Novedades y ofertas en tu correo').first().waitFor()
    const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Suscribirme' }) }).first()
    await form.scrollIntoViewIfNeeded(); await page.waitForTimeout(600)
    const email = form.locator('input[type="email"]')
    await email.fill('no-es-un-correo'); await form.getByRole('button', { name: 'Suscribirme' }).click()
    assert.equal(await email.evaluate((el) => el.validity.valid), false, 'the browser blocks a malformed address')
    // Without browser validation the server is the one that refuses it.
    await form.evaluate((el) => { el.noValidate = true })
    await form.getByRole('button', { name: 'Suscribirme' }).click(); await page.waitForTimeout(2500)
    assert.equal(await page.getByText('Recibimos tu correo. Gracias por tu interés.').count(), 0, 'no confirmation for an address the server refused')
    const address = `boletin-${engine}-${stamp}@example.test`
    await email.fill(address); await form.getByRole('button', { name: 'Suscribirme' }).click()
    await page.getByText('Recibimos tu correo. Gracias por tu interés.').first().waitFor({ timeout: 20000 })
    await page.screenshot({ path: resolve(shots, 'flow-newsletter-1440.png') })
    const forms = await call('GET', `/website/forms?siteId=${site.siteId}`)
    const newsletter = (forms.data ?? forms).find((f) => f.name === 'Newsletter')
    assert.ok(newsletter, 'the newsletter is a real form of the site')
    const subs = await call('GET', `/website/forms/${newsletter.id}/submissions?pageSize=100`)
    const rows = JSON.stringify(subs)
    assert.ok(rows.includes(address), 'the valid address is stored as a submission')
    assert.ok(!rows.includes('no-es-un-correo'), 'the malformed address was not stored')
    await ctx.close()
    return { form: newsletter.id }
  })

  await step('home: tablet and phone are shorter than the accepted-design baseline (9,068 px at 834, 7,775 px at 390)', async () => {
    const heights = {}
    for (const width of [834, 390]) {
      const { ctx, page } = await newVisitor(width)
      await page.goto(`${origin}/`); await page.locator('[data-atlas-page] li h3').first().waitFor(); await settle(page)
      heights[width] = await page.evaluate(() => document.documentElement.scrollHeight)
      await ctx.close()
    }
    assert.ok(heights[834] <= 9068 * 0.75, `834: ${heights[834]} px`); assert.ok(heights[390] <= 7775 * 0.9, `390: ${heights[390]} px`)
    return { heights }
  })

  for (const width of [1440, 834, 390]) {
    await step(`cards ${width}: in every row the price and the add button line up (long names, discounts, brands, options)`, async () => {
      const { ctx, page } = await newVisitor(width)
      const report = {}
      for (const path of ['/catalogo', '/ofertas']) {
        await page.goto(`${origin}${path}`); await page.locator('[data-atlas-page] li h3').first().waitFor(); await settle(page)
        const rows = await page.evaluate(() => {
          const items = [...document.querySelectorAll('[data-atlas-page] ul > li')].filter((li) => li.querySelector('h3'))
          const byRow = new Map()
          for (const li of items) {
            const top = Math.round(li.getBoundingClientRect().top)
            // The card's own action, whatever it says (Agregar, Elegir opción, Agotado): the last link or button.
            const button = [...li.querySelectorAll('a, button')].filter((el) => el.textContent.trim() && !el.closest('h3')).at(-1)
            const price = [...li.querySelectorAll('*')].find((el) => /^\$[\d,]+\.\d{2}$/.test(el.textContent.trim()) && !el.children.length)
            if (!button || !price) continue
            const row = byRow.get(top) ?? []; row.push({ name: li.querySelector('h3').textContent.trim(), button: Math.round(button.getBoundingClientRect().top), price: Math.round(price.getBoundingClientRect().top) }); byRow.set(top, row)
          }
          return [...byRow.values()].filter((r) => r.length > 1)
        })
        const off = rows.filter((r) => Math.max(...r.map((c) => c.button)) - Math.min(...r.map((c) => c.button)) > 2 || Math.max(...r.map((c) => c.price)) - Math.min(...r.map((c) => c.price)) > 2)
        assert.deepEqual(off, [], `${path}: cards in one row do not line up`)
        report[path] = rows.length
        await page.locator('[data-atlas-page] ul > li h3').first().scrollIntoViewIfNeeded(); await page.waitForTimeout(400)
        await page.screenshot({ path: resolve(shots, `cards-aligned${path.replace('/', '-')}-${width}.png`) })
      }
      await ctx.close()
      return { rows: report }
    })
  }

  await step('isolation: another company cannot read or change this site', async () => {
    const other = { Authorization: headers().Authorization, 'X-Runly-Company-Id': lab.other }
    const read = await fetch(`${lab.urls.api}/website/sites/${site.siteId}`, { headers: other })
    const write = await fetch(`${lab.urls.api}/website/sites/${site.siteId}/templates/atlas-mercado-next/apply`, { method: 'POST', headers: { ...other, 'Content-Type': 'application/json', 'Idempotency-Key': `iso-${stamp}-xxxxxxxxxxxx` }, body: JSON.stringify({ pageIds: ['home'], expectedRevision: 0, idempotencyKey: `iso-${stamp}-xxxxxxxxxxxx` }) })
    assert.ok([401, 403, 404].includes(read.status), `read ${read.status}`); assert.ok([401, 403, 404].includes(write.status), `write ${write.status}`)
    return { read: read.status, write: write.status }
  })

  for (const width of [390, 1440]) {
    await step(`visitor ${width}: an empty cart asks for no data; /gracias without an order claims no purchase; the brand is the site's`, async () => {
      const { ctx, page } = await newVisitor(width)
      await page.goto(`${origin}/carrito`); await page.getByText('Tu carrito está vacío').waitFor(); await settle(page)
      for (const text of ['Tus datos', 'Cupón', 'Código de descuento', 'Pagar con tarjeta']) assert.equal(await page.getByText(text, { exact: true }).count(), 0, `an empty cart does not show "${text}"`)
      await page.screenshot({ path: resolve(shots, `flow-cart-empty-${width}.png`), fullPage: true })
      await page.goto(`${origin}/gracias`); await page.getByText('No encontramos este pedido').waitFor(); await settle(page)
      for (const claim of [/Gracias por tu compra/, /en camino/]) assert.equal(await page.getByText(claim).count(), 0, `no ${claim} without an order`)
      await page.screenshot({ path: resolve(shots, `flow-thanks-no-order-${width}.png`), fullPage: true })
      const text = await page.locator('body').innerText()
      assert.ok(text.includes(BRAND) && !/\bBrote\b(?! Market)/.test(text), 'header, footer and copy carry the configured brand')
      assert.ok((await page.title()).includes(BRAND))
      await ctx.close()
    })
  }

  await step('account 1440: sign up, save a favorite on the product page, see it in the account', async () => {
    const { ctx, page } = await newVisitor(1440)
    await page.goto(`${origin}/cuenta`)
    await page.getByRole('button', { name: 'Crear cuenta' }).first().click()
    await page.getByLabel('Nombre').first().fill('Cliente de laboratorio'); await page.getByLabel('Correo').first().fill(`fav-${engine}-${stamp}@example.test`); await page.getByLabel('Contraseña').first().fill('Laboratorio-2026!')
    await page.getByRole('button', { name: 'Crear cuenta' }).last().click()
    await page.getByRole('button', { name: 'Cerrar sesión' }).waitFor({ timeout: 30000 })
    await page.goto(`${origin}/producto?p=${encodeURIComponent(bySlug('Lámpara de Cerámica Alba'))}`)
    await page.getByRole('heading', { name: 'Lámpara de Cerámica Alba' }).first().waitFor()
    await page.getByRole('button', { name: 'Guardar en favoritos' }).click()
    await page.getByRole('button', { name: 'En favoritos' }).waitFor()
    await page.goto(`${origin}/cuenta`); await page.getByText('Lámpara de Cerámica Alba').first().waitFor({ timeout: 20000 }); await settle(page)
    await page.screenshot({ path: resolve(shots, 'flow-account-favorite-1440.png'), fullPage: true })
    await ctx.close()
  })

  for (const width of [390, 1440]) {
    await step(`buyer ${width}: option, cart, coupon, delivery, simulated payment, thanks`, async () => {
      const { ctx, page } = await newVisitor(width)
      await page.goto(`${origin}/producto?p=${encodeURIComponent(bySlug('Botella Térmica'))}`)
      await page.getByRole('heading', { name: 'Botella Térmica' }).first().waitFor({ timeout: 30000 })
      await page.getByRole('button', { name: 'Capacidad: 750 ml', exact: true }).click()
      assert.equal(await page.getByRole('button', { name: 'Capacidad: 750 ml', exact: true }).getAttribute('aria-pressed'), 'true')
      await page.getByText(/\$\s?480/).first().waitFor()
      await page.evaluate(() => scrollTo(0, 700)); await page.waitForTimeout(600)
      await page.screenshot({ path: resolve(shots, `flow-product-option-${width}-scrolled-viewport.png`) })
      const navTop = await page.locator('nav').first().evaluate((el) => Math.round(el.getBoundingClientRect().top))
      assert.ok(navTop <= 1, `the sticky header stays at the top while scrolling (top ${navTop})`)
      await settle(page); await page.screenshot({ path: resolve(shots, `flow-product-option-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: 'Agregar al carrito' }).first().click()
      // A simple product straight from a card.
      await page.goto(`${origin}/catalogo?category=hogar`); await page.getByText('Vela Aromática Ámbar').first().waitFor()
      await page.locator('[data-atlas-page] li').filter({ has: page.locator('h3', { hasText: 'Vela Aromática Ámbar' }) }).getByRole('button', { name: 'Agregar' }).click()
      await page.goto(`${origin}/carrito`)
      await page.getByText('Botella Térmica').first().waitFor(); await page.getByText('Vela Aromática Ámbar').first().waitFor()
      await page.getByPlaceholder('Código de descuento').fill('BROTE10'); await page.getByRole('button', { name: 'Aplicar' }).click()
      await page.getByText('Cupón BROTE10 aplicado').waitFor({ timeout: 15000 })
      await page.getByRole('radio').first().check()
      await page.getByLabel('Correo', { exact: true }).fill(`cliente-${engine}-${width}-${stamp}@example.test`).catch(() => {})
      await page.getByLabel('Nombre', { exact: true }).fill('Cliente de laboratorio').catch(() => {})
      for (const [label, value] of [['Nombre de quien recibe', 'Cliente de laboratorio'], ['Calle y número', 'Av. Laboratorio 100'], ['Ciudad', 'Guadalajara'], ['Estado', 'Jalisco'], ['Código postal', '44100']]) await page.getByLabel(label).fill(value)
      await settle(page); await page.screenshot({ path: resolve(shots, `flow-cart-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: 'Pagar' }).click()
      await page.waitForURL((u) => u.href.startsWith(`${PAY}/pay/`), { timeout: 30000 })
      await page.getByRole('button', { name: 'Pagar con tarjeta de prueba' }).click()
      await page.waitForURL((u) => u.pathname === '/gracias', { timeout: 30000 })
      await page.getByRole('heading', { name: 'Gracias por tu compra' }).waitFor({ timeout: 30000 })
      assert.ok(await page.getByText(/Pedido n\.º \d+/).first().isVisible(), 'the confirmation shows the real order number')
      await settle(page); await page.screenshot({ path: resolve(shots, `flow-thanks-${width}.png`), fullPage: true })
      const number = new URL(page.url()).searchParams.get('pedido')
      await ctx.close()
      return { order: number }
    })
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// PHASE volume: a larger catalog in the same store (120 more products in one category, three brands, every fifth one
// discounted). The first engine seeds and republishes; both measure pagination, search, filters, sorting and timing.
// ---------------------------------------------------------------------------------------------------------------------
const VOLUME = 120
const volumeName = (i) => `Artículo de volumen ${String(i).padStart(3, '0')}`
async function volume() {
  const site = JSON.parse(readFileSync(siteFile, 'utf8'))
  const origin = `http://${site.hostname}:${publicPort}`
  await step(`volume: ${VOLUME} more products in the store, selected and published`, async () => {
    const found = await call('GET', '/catalog/products?limit=200&search=volumen')
    const ids = (found.items ?? found.data ?? found).filter((p) => /^Artículo de volumen \d{3}$/.test(p.name)).map((p) => p.id)
    const category = (await call('GET', '/catalog/categories')).find?.((c) => c.slug === 'volumen') ?? await call('POST', '/catalog/categories', { name: 'Volumen', slug: 'volumen', position: 20 })
    const cover = ids.length ? null : await upload('p-blocks')
    for (let i = 1; i <= VOLUME && ids.length < VOLUME; i++) {
      const price = 100 + i * 7
      const row = await call('POST', '/catalog/products', { name: volumeName(i), slug: `articulo-volumen-${i}-${stamp}`, description: 'Producto de volumen del laboratorio: no se vende ni se cobra.', product_type: 'SIMPLE', price, ...(i % 5 === 0 && { compare_price: Math.round(price * 1.25) }), sku: `MV-${i}-${stamp}`, currency: 'MXN', published: true, cover_asset_id: cover, images: [cover], track_stock: false, category_id: category.id })
      ids.push(row.id)
    }
    if (cover) {
    const csv = ['SKU,Nombre,Marca', ...ids.map((_, k) => `MV-${k + 1}-${stamp},"${volumeName(k + 1)}","${['Norte', 'Sur', 'Este'][k % 3]}"`)].join('\n')
    const form = new FormData(); form.set('file', new File([csv], 'marcas.csv', { type: 'text/csv' }))
    assert.ok((await fetch(`${lab.urls.api}/catalog/import/apply`, { method: 'POST', headers: headers(), body: form })).ok, 'brand import')
    }
    assert.equal(ids.length, VOLUME)
    let fresh = await call('GET', `/website/sites/${site.siteId}`)
    await call('PUT', `/website/sites/${site.siteId}/catalog/selection`, { productIds: [...site.products.map((p) => p.id), ...ids], expectedRevision: Number(fresh.draftRevision) })
    fresh = await call('GET', `/website/sites/${site.siteId}`)
    const created = await call('POST', `/website/sites/${site.siteId}/releases`, { kind: 'builder', baseReleaseId: fresh.activeReleaseId ?? null, expectedDraftRevision: String(fresh.draftRevision), expectedPublicationRevision: String(fresh.publicationRevision), changes: { publishPageIds: [site.pages['/catalogo']], unpublishPageIds: [], includeThemeAndMenus: false } })
    let release = created
    for (let i = 0; release.state === 'preparing' && i < 80; i++) { await new Promise((r) => setTimeout(r, 1500)); release = await call('GET', `/website/sites/${site.siteId}/releases/${created.id}`) }
    assert.equal(release.state, 'ready', `release ${release.failureCode ?? ''}`)
    await call('POST', `/website/sites/${site.siteId}/publication/activate`, { releaseId: release.id, manifestHash: release.manifestHash, expectedDraftRevision: String(release.draftRevision), expectedPublicationRevision: String(release.publicationRevision) })
    return { seeded: ids.length }
  })

  const total = site.products.length + VOLUME, pages = Math.ceil(total / 20)
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'es-MX' }), page = await ctx.newPage(); watch(page); lastPage = page
  const names = () => page.locator('[data-atlas-page] li h3').allInnerTexts()
  const timed = async (url, until) => { const t = Date.now(); await page.goto(url); await until(); return Date.now() - t }
  await step(`volume ${engine}: ${total} products paginate (20 a page), every page answers fast`, async () => {
    const first = await timed(`${origin}/catalogo`, () => page.getByText(`Página 1 de ${pages}`).waitFor({ timeout: 20000 }))
    assert.equal((await names()).length, 20)
    const seen = new Set(await names())
    const turns = []
    for (let n = 2; n <= pages; n++) {
      const before = await names(), t = Date.now()
      await page.getByRole('button', { name: 'Siguiente', exact: true }).click(); await page.getByText(`Página ${n} de ${pages}`).waitFor()
      // The page label updates first; the turn ends when the new cards are on screen.
      await page.waitForFunction((prev) => { const now = [...document.querySelectorAll('[data-atlas-page] li h3')].map((h) => h.innerText); return now.length > 0 && now.every((n) => !prev.includes(n)) }, before); turns.push(Date.now() - t)
      assert.equal(new URL(page.url()).searchParams.get('page'), String(n), 'the page number is in the address')
      for (const name of await names()) seen.add(name)
    }
    assert.equal(seen.size, total, 'every product appears exactly once across the pages')
    assert.equal((await names()).length, total - (pages - 1) * 20, 'the last page holds the rest')
    const reload = await timed(page.url(), () => page.getByText(`Página ${pages} de ${pages}`).waitFor())
    assert.ok(first < 6000 && Math.max(...turns) < 4000, `first ${first} ms, slowest page turn ${Math.max(...turns)} ms`)
    return { firstMs: first, slowestTurnMs: Math.max(...turns), reloadLastPageMs: reload, pages }
  })
  await step(`volume ${engine}: search, category and brand filters, offers and sorting stay exact at volume`, async () => {
    const search = await timed(`${origin}/buscar?q=${encodeURIComponent(volumeName(77))}`, () => page.getByText(volumeName(77)).first().waitFor())
    assert.deepEqual(await names(), [volumeName(77)])
    await page.goto(`${origin}/catalogo?category=volumen&sort=price-asc`); await page.getByText(`Página 1 de ${VOLUME / 20}`).waitFor()
    assert.deepEqual((await names()).slice(0, 3), [volumeName(1), volumeName(2), volumeName(3)])
    await page.goto(`${origin}/catalogo?category=volumen&sort=price-desc`); await page.getByText(volumeName(VOLUME)).first().waitFor()
    assert.equal((await names())[0], volumeName(VOLUME))
    await page.goto(`${origin}/catalogo?category=volumen&brand=Sur&sort=name`); await page.getByText(volumeName(2)).first().waitFor()
    const sur = await names()
    assert.ok(sur.length === 20 && sur.every((n) => (Number(n.slice(-3)) - 2) % 3 === 0), 'brand filter: only Sur')
    assert.deepEqual(sur, [...sur].sort((a, b) => a.localeCompare(b, 'es')), 'sorted by name')
    await page.goto(`${origin}/ofertas`); await page.getByText(/Página 1 de \d+/).waitFor({ timeout: 20000 })
    const offerPages = Number((await page.getByText(/Página 1 de \d+/).textContent()).match(/de (\d+)/)[1])
    assert.equal(offerPages, Math.ceil((VOLUME / 5 + 7) / 20), '/ofertas pages through every real discount')
    await page.screenshot({ path: resolve(shots, 'volume-catalog-1440.png') })
    return { searchMs: search, offerPages }
  })
  await ctx.close()
  if (engine === 'webkit') await removeVolume() // the last engine leaves the lab catalog as the build phase expects it
}
async function removeVolume() {
  await step('volume: remove the lab volume products', async () => {
    const found = await call('GET', '/catalog/products?limit=500&search=volumen')
    const rows = (found.items ?? found.data ?? found).filter((p) => /^Artículo de volumen \d{3}$/.test(p.name))
    for (const row of rows) await call('DELETE', `/catalog/products/${row.id}`)
    return { removed: rows.length }
  })
}

try {
  if (phase === 'build') await build(); else if (phase === 'volume') await volume(); else if (phase === 'volume-clean') await removeVolume(); else await visit()
} finally {
  await browser.close()
  const out = { phase, engine, at: new Date().toISOString(), results, serverErrors, browserErrors, abortedOnNavigation, payments: 'simulated' }
  writeFileSync(resolve(output, 'results', `mercado-${phase}-${engine}.json`), JSON.stringify(out, null, 2))
  const failed = results.filter((r) => r.result !== 'passed').length
  console.log(`${results.length - failed}/${results.length} passed; server errors ${serverErrors.length}; browser errors ${browserErrors.length}`)
  process.exitCode = failed || serverErrors.length ? 1 : 0
}
