// Aurum acceptance on the disposable lab: the template is chosen in the real creation wizard, edited in the Atlas editor
// (layers, inline text, image replacement, animation, section order, saved designs, global theme), saved, reopened,
// published and visited anonymously at 390/834/1440, then bought end to end against the simulated Stripe.
// Business data only goes through the modules' own APIs: Catalog products (photos, categories, variants, stock), the
// store settings (simulated Stripe keys, coupon, delivery) and two journal entries. No page document is written by code.
//   PHASE=build  RUNLY_WEBSITE_PRIVATE_DIR=<lab dir> node scripts/test-website-aurum.mjs      (Chromium, creates the site)
//   PHASE=visit  WEBSITE_TEST_BROWSER=chromium|webkit node scripts/test-website-aurum.mjs     (visitor + buyer)
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium, webkit } from 'playwright'

const privateDir = process.env.RUNLY_WEBSITE_PRIVATE_DIR ?? '.git/agent-sessions/aurum-private'
const output = resolve(process.env.RUNLY_WEBSITE_REVIEW_DIR ?? '.artifacts/website-aurum')
const phase = process.env.PHASE ?? 'build', engine = phase === 'build' ? 'chromium' : (process.env.WEBSITE_TEST_BROWSER ?? 'chromium')
const shots = resolve(output, 'shots', phase === 'build' ? 'editor' : `public-${engine}`)
mkdirSync(shots, { recursive: true }); mkdirSync(resolve(output, 'results'), { recursive: true })
const lab = JSON.parse(readFileSync(`${privateDir}/lab.json`, 'utf8')), publicPort = JSON.parse(readFileSync(`${privateDir}/public.json`, 'utf8')).port
const siteFile = resolve(output, 'results', 'aurum-site.json')
const stamp = Date.now().toString(36)
const results = [], serverErrors = [], browserErrors = []
const PAY = 'https://127.0.0.1:4292'
const PAGES = ['/', '/catalogo', '/colecciones', '/anillos', '/collares', '/aretes', '/pulseras', '/producto', '/nosotros', '/blog', '/articulo', '/contacto', '/carrito', '/cuenta', '/pedidos', '/gracias', '/envios', '/privacidad', '/terminos']

const login = await fetch(`${lab.urls.api}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: lab.admin.email, password: lab.admin.password }) }).then((r) => r.json())
const token = login.data.access_token
const headers = () => ({ Authorization: `Bearer ${token}`, 'X-Runly-Company-Id': lab.company, 'Idempotency-Key': `aurum-${Date.now()}-${Math.random().toString(36).slice(2)}` })
const call = async (method, path, body) => {
  const response = await fetch(`${lab.urls.api}${path}`, { method, headers: { ...headers(), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) })
  const json = await response.json().catch(() => ({})); assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(json).slice(0, 300)}`); return json.data ?? json
}
const upload = async (file) => {
  const form = new FormData()
  form.set('file', new File([readFileSync(`scripts/fixtures/website-aurum/${file}.webp`)], `${file}.webp`, { type: 'image/webp' })); form.set('moduleKey', 'runly.catalog'); form.set('entityType', 'Company'); form.set('entityId', lab.company); form.set('visibility', 'public')
  const json = await (await fetch(`${lab.urls.api}/files/upload`, { method: 'POST', headers: headers(), body: form })).json(); assert.ok(json.data?.id, `upload ${file}`); return json.data.id
}

const browser = await ({ chromium, webkit }[engine]).launch()
const watch = (target) => {
  target.on('pageerror', (error) => browserErrors.push(`${target.url()} ${error.message}`))
  target.on('response', (response) => { if (response.status() >= 500) serverErrors.push({ status: response.status(), path: new URL(response.url()).pathname }) })
}
let lastPage = null
async function step(name, fn) {
  const t = Date.now()
  try { const detail = await fn(); results.push({ name, result: 'passed', ms: Date.now() - t, ...detail }); console.log('ok  ', name) }
  catch (error) { await lastPage?.screenshot({ path: resolve(shots, `failure-${name.replace(/\W+/g, '-').slice(0, 60)}.png`), fullPage: true }).catch(() => {}); results.push({ name, result: 'failed', error: String(error?.message ?? error).slice(0, 600) }); console.log('FAIL', name, String(error?.message ?? error).slice(0, 400)) }
}

// ---------------------------------------------------------------------------------------------------------------------
// PHASE build: catalog, wizard, editor, publication.
// ---------------------------------------------------------------------------------------------------------------------
async function seedCatalog() {
  const categories = {}
  for (const [i, [slug, name]] of [['anillos', 'Anillos'], ['collares', 'Collares'], ['aretes', 'Aretes'], ['pulseras', 'Pulseras']].entries()) {
    const existing = (await call('GET', '/catalog/categories')).find?.((c) => c.slug === slug)
    categories[slug] = existing ?? await call('POST', '/catalog/categories', { name, slug, position: i })
  }
  const photos = {}
  for (const name of ['p-solitario', 'p-solitario-b', 'p-pave', 'p-argolla-rosa', 'p-aretes-perla', 'p-aretes-boton', 'p-collar-esmeralda', 'p-collar-perlas', 'p-pulsera-rigida', 'p-pulsera-rigida-b', 'diario-piedra']) photos[name] = await upload(name)
  const description = (text) => `${text} Pieza de demostración del laboratorio: no se vende ni se cobra.`
  const specs = [
    { name: 'Solitario Umbral', category: 'anillos', price: 38500, images: ['p-solitario', 'p-solitario-b'], text: 'Oro amarillo de 18 k con un diamante de laboratorio talla brillante montado en cuatro garras.', option: ['Talla', ['5', '6', '7']], stock: 6 },
    { name: 'Anillo Pavé Aurora', category: 'anillos', price: 24900, compare: 27900, images: ['p-pave'], text: 'Banda delgada con pavé continuo, pensada para usarse sola o junto a un solitario.', stock: 8 },
    { name: 'Argolla Rosa', category: 'anillos', price: 12800, images: ['p-argolla-rosa'], text: 'Argolla de oro rosa pulido con perfil ligeramente redondeado.', stock: 0 },
    { name: 'Aretes Perla Barroca', category: 'aretes', price: 9800, images: ['p-aretes-perla'], text: 'Perlas cultivadas de forma irregular sobre un poste de oro amarillo.', stock: 6 },
    { name: 'Aretes Botón Sol', category: 'aretes', price: 7400, images: ['p-aretes-boton'], text: 'Botones de oro satinado con un pequeño brillante al centro.', stock: 8 },
    { name: 'Collar Esmeralda', category: 'collares', price: 31200, images: ['p-collar-esmeralda'], text: 'Cabujón de esmeralda en un bisel de oro, colgado de una cadena fina.', stock: 2 },
    { name: 'Collar de Perlas Cultivadas', category: 'collares', price: 18600, images: ['p-collar-perlas'], text: 'Hilo de perlas cultivadas con broche de oro amarillo.', stock: 5 },
    { name: 'Esclava Rígida', category: 'pulseras', price: 21500, images: ['p-pulsera-rigida', 'p-pulsera-rigida-b'], text: 'Esclava de oro macizo con cierre invisible.', option: ['Oro', ['Amarillo', 'Rosa']], stock: 3 },
  ]
  const products = []
  for (const spec of specs) {
    // Fresh pieces every run (full stock, one per name for the site's Catálogo search): earlier copies are retired.
    const found = await call('GET', `/catalog/products?limit=100&search=${encodeURIComponent(spec.name)}`)
    const same = (found.items ?? found.data ?? found).filter((p) => p.name === spec.name).sort((a, b) => (a.id < b.id ? 1 : -1))
    for (const old of same) await call('DELETE', `/catalog/products/${old.id}`)
    const images = spec.images.map((name) => photos[name])
    const row = await call('POST', '/catalog/products', { name: spec.name, slug: `${spec.name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-')}-${stamp}`, description: description(spec.text), product_type: spec.option ? 'VARIABLE' : 'SIMPLE', price: spec.price, ...(spec.compare && { compare_price: spec.compare }), currency: 'MXN', published: true, cover_asset_id: images[0], images, track_stock: true, category_id: categories[spec.category].id })
    if (spec.option) {
      await call('POST', `/catalog/products/${row.id}/options`, { name: spec.option[0], values: spec.option[1] })
      for (const value of spec.option[1]) {
        const variant = await call('POST', `/catalog/products/${row.id}/variants`, { option_values: { [spec.option[0]]: value }, price: spec.price })
        await call('POST', `/catalog/products/${row.id}/stock-movements`, { variantId: variant.id, outletId: null, quantityDelta: String(spec.stock), reason: 'Existencia de laboratorio' })
      }
    } else if (spec.stock) await call('POST', `/catalog/products/${row.id}/stock-movements`, { variantId: null, outletId: null, quantityDelta: String(spec.stock), reason: 'Existencia de laboratorio' })
    products.push({ id: row.id, name: row.name, slug: row.slug, price: spec.price, category: spec.category, option: spec.option?.[0] ?? null, values: spec.option?.[1] ?? [], stock: spec.stock })
  }
  return { products, photos }
}

async function build() {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'es-MX', ignoreHTTPSErrors: true, reducedMotion: 'reduce' })
  await context.addInitScript((company) => localStorage.setItem('runly-active-company', company), lab.company)
  context.setDefaultTimeout(25000)
  const page = await context.newPage(); watch(page); lastPage = page
  const shot = (name, full = false) => page.screenshot({ path: resolve(shots, `${name}.png`), fullPage: full })
  const site = { pages: {} }
  let catalog

  await step('seed: catalog products with photos, categories, variants and stock', async () => { catalog = await seedCatalog(); return { products: catalog.products.length } })

  await page.goto(`${lab.urls.web}/app/login`)
  await page.locator('#identifier').fill(lab.admin.email); await page.locator('#password').fill(lab.admin.password)
  await page.getByRole('button', { name: /^(Acceder al sistema|Iniciar sesión)$/ }).click(); await page.waitForURL((url) => !url.pathname.includes('/login'))

  const draftOf = (path) => call('GET', `/website/sites/${site.siteId}/pages/${site.pages[path]}/draft`)
  await step('wizard: Sitio con Catálogo, choose Aurum, all 19 pages', async () => {
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/new`)
    await page.getByRole('radio', { name: /^Sitio con Catálogo/ }).click()
    await page.getByRole('button', { name: 'Siguiente', exact: true }).click()
    await page.getByLabel('Nombre del sitio').fill('Maison Lumière')
    await page.getByRole('button', { name: 'Siguiente', exact: true }).last().click()
    const card = page.getByRole('button', { name: 'Previsualizar plantilla Aurum · Luxury Commerce' })
    await card.waitFor(); await card.scrollIntoViewIfNeeded(); await shot('wizard-template-cards')
    await card.click()
    await page.getByText('Páginas a incluir').waitFor(); await shot('wizard-aurum-pages')
    await page.getByRole('button', { name: 'Crear con 19 páginas' }).click()
    await page.waitForURL((url) => /\/sites\/[0-9a-f-]{36}\/overview/.test(url.pathname), { timeout: 180000 })
    site.siteId = page.url().match(/sites\/([0-9a-f-]{36})/)[1]
    const pages = await call('GET', `/website/sites/${site.siteId}/pages`)
    for (const row of pages.items ?? pages) site.pages[row.routePath] = row.id
    assert.deepEqual(Object.keys(site.pages).sort(), [...PAGES].sort())
    const designs = await call('GET', `/website/sites/${site.siteId}/compositions`)
    const names = (designs.items ?? designs).map((d) => d.name)
    assert.ok(names.filter((n) => n.startsWith('Aurum · ')).length === 13, `saved designs: ${names.join(', ')}`)
    const home = await call('GET', `/website/sites/${site.siteId}/pages/${site.pages['/']}/draft`)
    // Header, footer and announcement bar are global compositions: the pages reference them, the site defines them once.
    const { components } = await call('GET', `/website/sites/${site.siteId}/components`)
    assert.deepEqual(Object.keys(components).sort(), ['aurum-announcement', 'aurum-footer', 'aurum-footer-compact', 'aurum-header'])
    for (const path of PAGES) {
      const blocks = Object.values((await draftOf(path)).document.blocks)
      assert.ok(!blocks.some((b) => b.type === 'NavbarBlock'), `${path} carries no header copy`)
      assert.ok(blocks.some((b) => b.type === 'ComponentRefBlock' && b.props.componentId === 'aurum-header'), `${path} references the header`)
    }
    const json = JSON.stringify([home.document, components])
    assert.ok(!json.includes('/website-templates/'), 'packaged images became company files')
    assert.ok(json.includes('"brand":"Maison Lumière"'), 'the navbar carries the wizard name')
    assert.ok(!/AURUM|Aurum|\{\{brand\}\}/.test(json.replace(/atlas-aurum|website-templates\/aurum|aurum-/gi, '')), 'no template brand or raw token survives in the created pages')
    return { siteId: site.siteId, pages: Object.keys(site.pages).length, designs: names.length, components: Object.keys(components) }
  })

  await step('site: address, store settings (simulated Stripe), catalog selection', async () => {
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/domains`)
    const slug = `maison-${stamp}`
    await page.getByLabel('Nombre de la dirección').fill(slug)
    await page.getByText('Ese nombre está disponible.', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Reservar dirección', exact: true }).click()
    await page.getByText(`${slug}.sites.localhost`, { exact: true }).first().waitFor()
    site.hostname = `${slug}.sites.localhost`
    const webhookSecret = readFileSync(`${privateDir}/whsec.txt`, 'utf8').trim()
    await call('PATCH', `/website/site/${site.siteId}`, { stripePublishableKey: 'pk_test_lab_simulator_only', stripeSecretKey: 'sk_test_lab_simulator_only' })
    await call('PUT', `/website/sites/${site.siteId}/commerce/settings`, { reservationMinutes: 30, pickupEnabled: false, supportEnabled: true, bookingPageIds: [], stockOutletId: null, liveEnabled: false, webhookSecret })
    await call('PUT', `/website/sites/${site.siteId}/account-settings`, { enabled: true, allowSignup: true, requireEmailVerification: false, sessionDays: 30 })
    await call('POST', `/website/sites/${site.siteId}/commerce/coupons`, { code: 'AURUM10', kind: 'percent', value: 10, active: true })
    await call('POST', `/website/sites/${site.siteId}/commerce/shipping-methods`, { name: 'Envío asegurado', kind: 'delivery', price: 0, freeOver: null, position: 0, active: true })
    // The pieces the store sells are chosen in the site's Catálogo section, as a person would.
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/catalog`)
    for (const product of catalog.products) {
      await page.getByPlaceholder('Buscar producto…').fill(product.name)
      const row = page.getByRole('row').filter({ hasText: product.name }).first()
      await row.getByRole('button', { name: 'Mostrar en este sitio' }).click()
      await row.getByRole('button', { name: 'Mostrar en este sitio' }).waitFor({ state: 'detached' })
    }
    await page.getByPlaceholder('Buscar producto…').fill(''); await shot('erp-catalog-selection')
    // Two journal entries for the Diario index and the article template (published from the publication dialog).
    const paragraph = (id, text) => ({ id, type: 'TextElementBlock', props: { text } })
    for (const [title, slug, excerpt, body] of [
      ['Cómo elegir un solitario', `como-elegir-un-solitario-${stamp}`, 'Talla, montura y proporción: tres decisiones que cambian cómo se ve la piedra.', 'La talla brillante devuelve más luz; la montura de cuatro garras deja que entre por los lados. Pide ver la pieza con luz de día antes de decidir.'],
      ['El cuidado de las perlas', `el-cuidado-de-las-perlas-${stamp}`, 'Las perlas se ponen al final y se quitan primero: una guía breve para conservarlas.', 'Guárdalas planas, lejos de otras joyas, y límpialas con un paño húmedo después de usarlas. Evita perfumes y lacas sobre el nácar.'],
    ]) {
      const post = await call('POST', '/website/blog/posts', { siteId: site.siteId, title, slug, excerpt, featuredImage: catalog.photos['diario-piedra'] })
      const doc = { schemaVersion: 1, id: `post-${slug}`, title, slug: `/${slug}`, visibility: 'public', regions: { main: { id: 'main', children: ['p1'] } }, blocks: { p1: paragraph('p1', body) }, seo: {} }
      await call('POST', `/website/blog/posts/${post.id}/save-draft`, { builderData: doc, expectedRevision: post.revision ?? 0 })
      ;(site.posts ??= []).push(title)
    }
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
    await shot('editor-home-desktop')
    await leftTab('Capas'); await page.waitForTimeout(400); await shot('editor-home-layers')
    // Section names are not rendered on the canvas: visible text means the Capas tree shows them.
    for (const name of ['Hero editorial', 'Colecciones destacadas', 'Historia de marca']) await page.getByText(name, { exact: true }).first().waitFor({ state: 'attached' })
    let draft = await draftOf('/')
    const hero = named(draft, 'Hero editorial'), heroTitle = Object.values(draft.document.blocks).find((b) => b.type === 'TextElementBlock' && b.props.tag === 'h1')
    // Inline text edit.
    const node = page.locator(`[data-block-id="${heroTitle.id}"] [data-atlas-inline-prop]`).first()
    await node.dblclick(); await page.keyboard.press('Control+A'); await page.keyboard.insertText('Oro que guarda memoria.'); await node.evaluate((el) => el.blur())
    // Entrance animation of the title.
    await pick(heroTitle.id); await category('Animaciones')
    await page.locator('.atlas-wb-field', { has: page.getByText('Animación de entrada', { exact: true }) }).locator('select').first().selectOption('blur-in')
    // Replace the hero photo from the media picker.
    const heroImage = Object.values(draft.document.blocks).find((b) => b.type === 'ImageElementBlock' && (hero.children?.default ?? []).length && JSON.stringify(b.props).includes('solitario'))
      ?? Object.values(draft.document.blocks).find((b) => b.type === 'ImageElementBlock')
    await pick(heroImage.id); await category('Contenido'); await page.getByRole('button', { name: 'Abrir selector de medios' }).first().click()
    await page.getByRole('tab', { name: 'Subir', exact: true }).click()
    await page.locator('.atlas-wb-media-modal input[type="file"]').setInputFiles('scripts/fixtures/website-aurum/diario-piedra.webp')
    await page.locator('.atlas-wb-media-modal').waitFor({ state: 'detached', timeout: 60000 })
    // Move the craft section above the brand story.
    const craft = named(draft, 'Galería editorial'), before = mainOrder(draft).indexOf(craft.id)
    await pick(craft.id); await page.getByRole('button', { name: 'Subir', exact: true }).first().click()
    draft = await save('/')
    assert.equal(draft.document.blocks[heroTitle.id].props.text, 'Oro que guarda memoria.')
    assert.equal(draft.document.blocks[heroTitle.id].props._animation?.preset, 'blur-in')
    assert.notEqual(draft.document.blocks[heroImage.id].props.src, heroImage.props.src, 'the image was replaced')
    assert.match(draft.document.blocks[heroImage.id].props.src, /^file:/)
    assert.equal(mainOrder(draft).indexOf(craft.id), before - 1, 'the section moved up one place')
    // Close and reopen: everything is still there.
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/pages`); await page.waitForTimeout(800)
    await openEditor('/')
    await page.locator(`[data-block-id="${heroTitle.id}"]`, { hasText: 'Oro que guarda memoria.' }).waitFor()
    await shot('editor-home-after-edit')
    for (const [device, name] of [['Tableta', 'tablet'], ['Móvil', 'phone']]) {
      const radio = page.getByRole('radio', { name: device, exact: true })
      if (await radio.isVisible().catch(() => false)) { await radio.click(); await page.waitForTimeout(500); await shot(`editor-home-${name}`) }
    }
    await page.getByRole('radio', { name: 'Escritorio', exact: true }).click().catch(() => {})
    return { heroTitle: heroTitle.id, moved: craft.id }
  })

  await step('editor: a saved Aurum design inserts as editable blocks', async () => {
    await openEditor('/nosotros')
    await leftTab('Mis diseños'); await page.waitForTimeout(400); await shot('editor-saved-designs')
    const before = Object.keys((await draftOf('/nosotros')).document.blocks).length
    await page.getByRole('button', { name: /Aurum · Beneficios/ }).first().click()
    const draft = await save('/nosotros')
    assert.ok(Object.keys(draft.document.blocks).length > before, 'the design added blocks')
    return { added: Object.keys(draft.document.blocks).length - before }
  })

  await step('editor: the product page keeps its catalog bindings', async () => {
    await openEditor('/producto'); await shot('editor-product')
    const draft = await draftOf('/producto'), blocks = Object.values(draft.document.blocks)
    for (const type of ['ProductDetailTemplateBlock', 'ProductGalleryBlock', 'ProductVariantPickerBlock', 'ProductQuantityBlock', 'RelatedProductsBlock']) assert.ok(blocks.some((b) => b.type === type), type)
    const fields = new Set(blocks.map((b) => b.props._bind?.field).filter(Boolean))
    for (const field of ['title', 'price', 'description', 'addToCart']) assert.ok(fields.has(field), `binding ${field}`)
    return { bindings: [...fields].sort() }
  })

  // ---- Atlas Next: per-element colors next to theme-linked ones ----
  // Inspector groups are an accordion: open the one that holds the text color.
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
    site.colorProbe = { own: own.id, linked: linked.id }
    return site.colorProbe
  })

  await step('theme: a global color change reaches every page', async () => {
    await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/appearance`)
    await page.getByText('Acento', { exact: true }).first().waitFor(); await shot('erp-appearance-before')
    // The builder palette (tokens.color), not the legacy flat keys.
    await page.getByText('Texto sobre el principal', { exact: true }).waitFor()
    await page.locator('div.rounded-lg', { has: page.getByText('Acento', { exact: true }) }).locator('input[type="text"]').first().fill('#8C6A43')
    await page.getByRole('button', { name: 'Guardar tema' }).click(); await page.getByText('Tema guardado').first().waitFor()
    // Not chosen with "Elegir para el borrador" on purpose: the release resolves the site's default theme as the preview does.
    await shot('erp-appearance-after')
    const themes = await call('GET', `/website/themes?siteId=${site.siteId}`)
    const theme = await call('GET', `/website/themes/${(themes.items ?? themes)[0].id}`)
    assert.equal(theme.tokens.color.accent, '#8C6A43'); assert.equal(theme.tokens.accent, undefined, 'no legacy flat keys')
    return { accent: theme.tokens.color.accent }
  })

  await step('theme: the heading font changes globally (Tipografía)', async () => {
    await page.getByRole('tab', { name: 'Tipografía' }).or(page.getByRole('button', { name: 'Tipografía', exact: true })).first().click()
    await page.getByLabel('Fuente de títulos').click()
    await page.getByRole('option', { name: /Playfair Display/ }).first().click()
    await page.getByRole('button', { name: 'Guardar tema' }).click(); await page.getByText('Tema guardado').first().waitFor()
    await shot('erp-typography-after')
    const themes = await call('GET', `/website/themes?siteId=${site.siteId}`)
    const theme = await call('GET', `/website/themes/${(themes.items ?? themes)[0].id}`)
    assert.match(theme.tokens.font.heading, /Playfair Display/)
    return { heading: theme.tokens.font.heading, body: theme.tokens.font.sans }
  })

  const publishSaved = async (posts = []) => {
    await openEditor('/')
    await page.getByRole('button', { name: 'Publicar lo guardado', exact: true }).click()
    const dialog = page.getByRole('dialog').last()
    for (const title of posts) await dialog.getByRole('checkbox', { name: `Publicar la entrada ${title}`, exact: true }).click()
    await dialog.getByRole('button', { name: 'Preparar publicación', exact: true }).click()
    await dialog.getByRole('button', { name: 'Activar versión', exact: true }).click({ timeout: 180000 })
    await dialog.getByRole('button', { name: 'Listo', exact: true }).waitFor({ timeout: 120000 })
    await dialog.getByRole('button', { name: 'Listo', exact: true }).click()
    const row = await call('GET', `/website/sites/${site.siteId}`)
    const release = await call('GET', `/website/sites/${site.siteId}/releases/${row.activeReleaseId}`)
    assert.equal(release.manifest.runtime.rendererVersion, process.env.AURUM_EXPECT_RENDERER ?? '0.14.0')
    return release
  }
  await step('publish: preview, prepare and activate the release', async () => {
    const release = await publishSaved(site.posts ?? [])
    site.releaseId = release.id
    return { releaseId: release.id, pages: Object.keys(release.manifest.pages ?? {}).length || undefined }
  })

  // ---- Global compositions: one edit, every page; drafts until publication; earlier versions keep their content ----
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
  const ANNOUNCE = '#FFFFFF'
  await step('global: a menu item and the announcement color change once, in Componentes; every page draft follows, the public site waits', async () => {
    await editComponent('/nosotros', 'aurum-header', async () => {
      const root = await page.locator('[data-block-id]').first().getAttribute('data-block-id'); await pick(root); await category('Contenido')
      const links = page.getByLabel(/^Enlace \| \/ruta/).first()
      await links.fill((await links.inputValue()).replace('Diario | /blog', 'Revista | /blog'))
      await shot('global-header-editing')
    })
    await editComponent('/nosotros', 'aurum-announcement', async () => {
      const ids = await page.locator('[data-block-id]').evaluateAll((nodes) => nodes.map((n) => n.dataset.blockId)); await pick(ids[1])
      await (await textColorField()).fill(ANNOUNCE)
    })
    const { components } = await call('GET', `/website/sites/${site.siteId}/components`)
    assert.match(JSON.stringify(components['aurum-header']), /Revista \| \/blog/)
    assert.match(JSON.stringify(components['aurum-announcement']), new RegExp(ANNOUNCE))
    // Every page still references the one definition: nothing was copied into the pages.
    for (const path of PAGES) assert.ok(!JSON.stringify((await draftOf(path)).document).includes('Revista'), `${path} holds no copy`)
    assert.ok(!(await publicText('/catalogo', 'nav')).includes('Revista'), 'the public site keeps the published menu until the next publication')
    return { header: 'Diario -> Revista', announcementColor: ANNOUNCE }
  })

  await step('page: one page hides the announcement bar and swaps the footer; another changes only its own announcement text', async () => {
    await openEditor('/contacto')
    let draft = await draftOf('/contacto')
    await pick(refOf(draft, 'aurum-announcement').id); await page.keyboard.press('Delete')
    await pick(refOf(draft, 'aurum-footer').id)
    await page.getByRole('combobox', { name: 'Sustituir por' }).selectOption('aurum-footer-compact'); await shot('global-replace-footer')
    draft = await save('/contacto')
    assert.equal(refOf(draft, 'aurum-announcement'), undefined); assert.ok(refOf(draft, 'aurum-footer-compact')); assert.equal(refOf(draft, 'aurum-footer'), undefined)
    await openEditor('/nosotros')
    await pick(refOf(await draftOf('/nosotros'), 'aurum-announcement').id)
    const field = page.locator('[aria-label^="Componente "] input, [aria-label^="Componente "] textarea').first()
    await field.fill('Solo en Nosotros: visita el taller con cita'); await shot('global-override')
    draft = await save('/nosotros')
    assert.ok(JSON.stringify(refOf(draft, 'aurum-announcement').props.overrides).includes('Solo en Nosotros'))
    const { components } = await call('GET', `/website/sites/${site.siteId}/components`)
    assert.ok(!JSON.stringify(components).includes('Solo en Nosotros'), 'a page override never changes the definition')
    return { contacto: ['no announcement', 'aurum-footer-compact'], nosotros: 'announcement override' }
  })

  await step('publish v2, then restore v1 from Publicaciones and reactivate v2: each version keeps its own header', async () => {
    const v2 = await publishSaved()
    assert.match(await publicText('/catalogo', 'nav'), /Revista/)
    const backTo = async (label) => {
      await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${site.siteId}/publishing`)
      await page.getByRole('button', { name: 'Volver a esta versión' }).first().click()
      await page.getByRole('dialog').getByRole('button', { name: 'Volver a esta versión' }).click()
      await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 60000 }); await shot(`global-rollback-${label}`)
    }
    await backTo('v1')
    assert.equal((await call('GET', `/website/sites/${site.siteId}`)).activeReleaseId, site.releaseId)
    const restored = await publicText('/catalogo', 'nav')
    assert.ok(restored.includes('Diario') && !restored.includes('Revista'), 'v1 still has the menu it was published with')
    await backTo('v2')
    assert.equal((await call('GET', `/website/sites/${site.siteId}`)).activeReleaseId, v2.id)
    assert.match(await publicText('/catalogo', 'nav'), /Revista/)
    site.releaseV2 = v2.id
    return { v1: site.releaseId, v2: v2.id }
  })

  writeFileSync(siteFile, JSON.stringify({ ...site, products: catalog?.products ?? [] }, null, 2))
  await context.close()
}

// ---------------------------------------------------------------------------------------------------------------------
// PHASE visit: anonymous pages at three widths, then the buyer.
// ---------------------------------------------------------------------------------------------------------------------
async function visit() {
  const site = JSON.parse(readFileSync(siteFile, 'utf8'))
  const origin = `http://${site.hostname}:${publicPort}`
  const ring = site.products.find((p) => p.name === 'Solitario Umbral'), sale = site.products.find((p) => p.name === 'Anillo Pavé Aurora')
  const newVisitor = async (width) => {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : width < 1000 ? 1112 : 1000 }, locale: 'es-MX', ignoreHTTPSErrors: true })
    const page = await ctx.newPage(); watch(page); lastPage = page
    const consoleErrors = []
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource: the server responded with a status of 401/.test(m.text())) consoleErrors.push(m.text().slice(0, 200)) })
    return { ctx, page, consoleErrors }
  }
  const scrollThrough = (page) => page.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 350) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)) } scrollTo(0, 0) })
  // What a visitor really sees: waits for the data, walks the page so scroll reveals fire, and returns to the top
  // (a full-page capture of a sticky header otherwise paints it wherever the page was last scrolled).
  const settle = async (page) => { await page.waitForLoadState('networkidle').catch(() => {}); await page.evaluate(() => document.fonts.ready); await scrollThrough(page); await page.waitForTimeout(1200) }
  const shown = (locator) => locator.evaluate((el) => { let o = 1; for (let n = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); const r = el.getBoundingClientRect(); return o > 0.98 && r.width > 0 && r.height > 0 })
  const query = { '/producto': `?p=${encodeURIComponent(ring.slug)}`, '/catalogo': '' }

  for (const width of [390, 834, 1440]) {
    await step(`visitor ${width}: all 19 pages render, no overflow, no console errors`, async () => {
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

  await step('global compositions: the published header, footer and announcement bar on every page (SSR and browser)', async () => {
    const { ctx, page } = await newVisitor(1440)
    const noAnnouncement = ['/contacto', '/gracias'], compact = ['/contacto', '/gracias']
    const seen = {}
    for (const path of PAGES) {
      const response = await page.goto(`${origin}${path}${query[path] ?? ''}`), html = await response.text()
      // Server-rendered HTML already carries the expanded compositions.
      assert.match(html, /Revista/, `${path}: SSR header`)
      await page.locator('[data-atlas-page]').first().waitFor()
      assert.match(await page.locator('nav').first().innerText(), /Revista/, `${path}: menu`)
      assert.ok(!/>\s*Diario\s*</.test(await page.locator('nav').first().innerHTML()), `${path}: no old menu item`)
      const bar = page.getByText(/Anuncio de ejemplo|Solo en Nosotros/i).first()
      if (noAnnouncement.includes(path)) assert.equal(await bar.count(), 0, `${path}: hides the announcement bar`)
      else {
        assert.equal(await bar.evaluate((el) => getComputedStyle(el).color), 'rgb(255, 255, 255)', `${path}: announcement color`)
        assert.equal(/Solo en Nosotros/i.test(await bar.innerText()), path === '/nosotros', `${path}: announcement text`)
      }
      const footer = await page.locator('[data-atlas-page]').first().innerText()
      assert.equal(/Mis pedidos/.test(footer.slice(-600)), !compact.includes(path), `${path}: ${compact.includes(path) ? 'compact' : 'full'} footer`)
      seen[path] = compact.includes(path) ? 'compacto' : 'completo'
    }
    await page.goto(`${origin}/contacto`); await settle(page); await page.screenshot({ path: resolve(shots, 'global-contacto-1440.png'), fullPage: true })
    await ctx.close()
    return { pages: Object.keys(seen).length, footers: seen }
  })

  await step('visitor: home links into a collection, the collection into a piece', async () => {
    const { ctx, page } = await newVisitor(1440)
    await page.goto(`${origin}/`)
    await page.getByText('Oro que guarda memoria.').first().waitFor()
    const accent = await page.evaluate(() => getComputedStyle(document.querySelector('[data-atlas-page]') ?? document.documentElement).getPropertyValue('--atlas-color-accent').trim())
    assert.equal(accent.toLowerCase(), '#8c6a43', 'the theme accent changed in Apariencia reaches the public site')
    await page.locator('a[href="/anillos"]').first().click()
    await page.waitForURL((u) => u.pathname === '/anillos')
    await page.getByText('Solitario Umbral').first().waitFor()
    assert.equal(await page.getByText('Collar Esmeralda').count(), 0, 'the collection only lists rings')
    await page.getByText('Anillo Pavé Aurora').first().waitFor()
    await settle(page)
    const cards = page.locator('[data-atlas-page] h3', { hasText: /Solitario Umbral|Anillo Pavé Aurora/ })
    assert.ok(await cards.count() >= 2, 'the collection lists its pieces')
    for (let i = 0; i < await cards.count(); i++) assert.ok(await shown(cards.nth(i)), 'every product card is really visible after load (opacity 1)')
    await page.screenshot({ path: resolve(shots, 'flow-collection-anillos-1440.png'), fullPage: true })
    await page.getByRole('link', { name: /Ver pieza/ }).first().click()
    await page.waitForURL((u) => u.pathname === '/producto')
    await page.getByRole('heading').first().waitFor()
    await ctx.close()
  })

  // ---- Atlas Next checks ----
  const rgb = (hex) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`
  await step('visitor: theme colors and the heading font reach the site; the element with its own color keeps it', async () => {
    const { ctx, page } = await newVisitor(1440)
    const fonts = []
    page.on('response', (r) => { if (r.url().includes('/public/website/fonts/')) fonts.push([new URL(r.url()).pathname.split('/').pop(), r.status()]) })
    await page.goto(`${origin}/nosotros`); await settle(page)
    const probe = await page.evaluate(() => {
      const root = document.querySelector('[data-atlas-page]'), h1 = root.querySelector('h1'), h2 = root.querySelector('h2')
      return { h1Color: getComputedStyle(h1).color, h2Font: getComputedStyle(h2).fontFamily, playfair: document.fonts.check('400 40px "Playfair Display"'), dmsans: document.fonts.check('400 16px "DM Sans"'),
        accentLinked: [...root.querySelectorAll('p, span, div')].filter((n) => n.childElementCount === 0 && n.textContent.trim()).map((n) => getComputedStyle(n).color) }
    })
    assert.equal(probe.h1Color, rgb('#7A1F2B'), 'the color picked for one element stays after the global accent change')
    assert.ok(probe.accentLinked.includes(rgb('#8C6A43')), 'an element linked to the theme accent paints the new accent')
    assert.match(probe.h2Font, /Playfair Display/, 'headings follow the theme heading font')
    assert.ok(probe.playfair && probe.dmsans, 'the heading and body web fonts are loaded')
    assert.ok(fonts.length && fonts.every(([, s]) => s === 200), `web fonts served from the site origin: ${JSON.stringify(fonts)}`)
    await page.screenshot({ path: resolve(shots, 'next-theme-nosotros-1440.png'), fullPage: true })
    await ctx.close()
    return { fonts: fonts.map(([f]) => f), h2Font: probe.h2Font }
  })

  await step('visitor: category and availability from the address; the chosen filter stays in the address', async () => {
    const { ctx, page } = await newVisitor(1440)
    await page.goto(`${origin}/catalogo?category=collares`)
    await page.getByText('Collar Esmeralda').first().waitFor()
    assert.equal(await page.getByText('Solitario Umbral').count(), 0, '?category=collares lists only necklaces')
    assert.equal(await page.getByRole('group', { name: 'Categorías' }).getByRole('button', { name: 'Collares', exact: true }).getAttribute('aria-pressed'), 'true')
    await page.getByRole('group', { name: 'Categorías' }).getByRole('button', { name: 'Anillos', exact: true }).click()
    await page.waitForURL((u) => u.searchParams.get('category') === 'anillos')
    await page.getByText('Solitario Umbral').first().waitFor()
    await page.reload(); await page.getByText('Solitario Umbral').first().waitFor()
    assert.equal(await page.getByText('Collar Esmeralda').count(), 0, 'the filter survives a reload')
    // Variants: the ring is sold by size (stock on its variants), the rose band has no stock at all.
    await page.goto(`${origin}/catalogo?category=anillos&stock=1`)
    await page.getByText('Solitario Umbral').first().waitFor()
    assert.equal(await page.getByText('Argolla Rosa').count(), 0, 'only available pieces: the out-of-stock band is gone, the ring with stocked sizes stays')
    await page.goto(`${origin}/catalogo?category=anillos`); await settle(page)
    const card = (name) => page.locator('[data-atlas-page] h3', { hasText: name }).first().locator('xpath=ancestor::*[.//img][1]')
    assert.equal(await card('Solitario Umbral').getByText(/Agotad/i).count(), 0, 'a product whose variants have stock is not shown as sold out')
    await page.screenshot({ path: resolve(shots, 'next-catalog-anillos-1440.png'), fullPage: true })
    // The product name is a link to its page (keeps its h3).
    await page.locator('[data-atlas-page] h3 a', { hasText: 'Solitario Umbral' }).first().click()
    await page.waitForURL((u) => u.pathname === '/producto' && /solitario-umbral/.test(u.search))
    await ctx.close()
  })

  await step('visitor (reduced motion): nothing keeps animating and loop copies stay hidden', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'es-MX', ignoreHTTPSErrors: true, reducedMotion: 'reduce' })
    const page = await ctx.newPage(); watch(page)
    await page.goto(`${origin}/`); await settle(page)
    const state = await page.evaluate(() => ({ running: document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getTiming?.().iterations ?? 1) === Infinity).length,
      copies: [...document.querySelectorAll('[data-atlas-page] [aria-hidden="true"]')].filter((n) => n.textContent.trim().length > 20 && n.getBoundingClientRect().height > 0 && getComputedStyle(n).display !== 'none').length }))
    assert.equal(state.running, 0, 'no infinite animation runs with reduced motion'); assert.equal(state.copies, 0, 'no visible duplicated loop text')
    await page.screenshot({ path: resolve(shots, 'next-reduced-motion-home-1440.png'), fullPage: true })
    await ctx.close()
    return state
  })

  await step('isolation: another company cannot read or change this site', async () => {
    const other = { Authorization: headers().Authorization, 'X-Runly-Company-Id': lab.other }
    const read = await fetch(`${lab.urls.api}/website/sites/${site.siteId}`, { headers: other })
    const write = await fetch(`${lab.urls.api}/website/sites/${site.siteId}/templates/atlas-aurum/apply`, { method: 'POST', headers: { ...other, 'Content-Type': 'application/json', 'Idempotency-Key': `iso-${stamp}-xxxxxxxxxxxx` }, body: JSON.stringify({ pageIds: ['home'], expectedRevision: 0, idempotencyKey: `iso-${stamp}-xxxxxxxxxxxx` }) })
    assert.ok([401, 403, 404].includes(read.status), `read ${read.status}`); assert.ok([401, 403, 404].includes(write.status), `write ${write.status}`)
    return { read: read.status, write: write.status }
  })

  await step('visitor: the Diario lists the entries and opens one in the article template', async () => {
    const { ctx, page } = await newVisitor(1440)
    await page.goto(`${origin}/blog`)
    await page.getByText('El cuidado de las perlas').first().waitFor()
    await page.getByRole('link', { name: 'Leer' }).first().click()
    await page.waitForURL((u) => u.pathname === '/articulo')
    await page.getByText(/La talla brillante devuelve más luz|Guárdalas planas/).first().waitFor()
    await settle(page)
    const h1 = await page.locator('[data-atlas-page] h1').last().boundingBox(), lede = page.locator('[data-atlas-page] p').filter({ hasText: /\S/ })
    const frames = await page.locator('[data-atlas-page] img[alt="Imagen del artículo"]').evaluateAll((list) => list.map((i) => i.naturalWidth))
    assert.ok(frames.every((w) => w > 0), 'an article without an image leaves no empty image frame')
    assert.ok(h1 && await lede.count() > 0)
    await page.screenshot({ path: resolve(shots, 'flow-article-1440.png'), fullPage: true })
    await ctx.close()
  })

  for (const width of [390, 1440]) {
    await step(`visitor ${width}: an empty cart asks for no data, and /gracias without an order claims no purchase`, async () => {
      const { ctx, page } = await newVisitor(width)
      await page.goto(`${origin}/carrito`)
      await page.getByText('Tu carrito está vacío').waitFor()
      await settle(page)
      for (const text of ['Tus datos', 'Cupón', 'Código de descuento', 'Pagar con tarjeta', 'Resumen', 'Correo']) assert.equal(await page.getByText(text, { exact: true }).count(), 0, `an empty cart does not show "${text}"`)
      // Blocks with nothing to show leave no padded band: no displayed store section is empty.
      assert.equal(await page.evaluate(() => [...document.querySelectorAll('.rs-section')].filter((s) => getComputedStyle(s).display !== 'none' && !s.lastElementChild?.childElementCount).length), 0, 'empty store sections collapse')
      const gap = await page.evaluate(() => { const b = [...document.querySelectorAll('a')].find((a) => a.textContent.includes('Explorar la tienda')).getBoundingClientRect().bottom, t = [...document.querySelectorAll('*')].find((e) => e.textContent.trim() === 'Garantía').getBoundingClientRect().top; return Math.round(t - b) })
      assert.ok(gap < 330, `empty cart to benefits: ${gap}px`)
      await page.screenshot({ path: resolve(shots, `flow-cart-empty-${width}.png`), fullPage: true })
      await page.goto(`${origin}/gracias`)
      await page.getByText('No encontramos este pedido').waitFor()
      await settle(page)
      for (const claim of [/Gracias por tu compra/, /en camino/, /guía de envío/]) assert.equal(await page.getByText(claim).count(), 0, `no ${claim} without an order`)
      await page.screenshot({ path: resolve(shots, `flow-thanks-no-order-${width}.png`), fullPage: true })
      const text = await page.locator('body').innerText()
      assert.ok(/Maison Lumière/.test(text) && !/AURUM|Aurum/.test(text), 'header, footer and copy carry the configured brand, not the template name')
      assert.ok((await page.title()).includes('Maison Lumière'), 'the page title carries the configured brand')
      await ctx.close()
    })
    await step(`buyer ${width}: variant, cart, coupon, delivery, simulated payment, thanks`, async () => {
      const { ctx, page } = await newVisitor(width)
      await page.goto(`${origin}/producto?p=${encodeURIComponent(ring.slug)}`)
      await page.getByRole('heading', { name: 'Solitario Umbral' }).first().waitFor({ timeout: 30000 })
      await page.getByRole('button', { name: 'Talla: 6', exact: true }).click()
      assert.equal(await page.getByRole('button', { name: 'Talla: 6', exact: true }).getAttribute('aria-pressed'), 'true')
      await page.evaluate(() => scrollTo(0, 700)); await page.waitForTimeout(600)
      await page.screenshot({ path: resolve(shots, `flow-product-variant-${width}-scrolled-viewport.png`) })
      const navTop = await page.locator('nav').first().evaluate((el) => Math.round(el.getBoundingClientRect().top))
      assert.ok(navTop <= 1, `the sticky header stays glued to the top of the viewport while scrolling (top ${navTop})`)
      await settle(page)
      await page.screenshot({ path: resolve(shots, `flow-product-variant-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: 'Agregar al carrito' }).first().click()
      await page.goto(`${origin}/producto?p=${encodeURIComponent(sale.slug)}`)
      await page.getByRole('heading', { name: 'Anillo Pavé Aurora' }).first().waitFor()
      await page.getByRole('button', { name: 'Agregar al carrito' }).first().click()
      await page.goto(`${origin}/carrito`)
      await page.getByText('Solitario Umbral').first().waitFor(); await page.getByText('Anillo Pavé Aurora').first().waitFor()
      await page.getByPlaceholder('Código de descuento').fill('AURUM10'); await page.getByRole('button', { name: 'Aplicar' }).click()
      await page.getByText('Cupón AURUM10 aplicado').waitFor({ timeout: 15000 })
      await page.getByRole('radio').first().check()
      await page.getByLabel('Correo', { exact: true }).fill(`cliente-${engine}-${width}-${stamp}@example.test`).catch(() => {})
      await page.getByLabel('Nombre', { exact: true }).fill('Cliente de laboratorio').catch(() => {})
      for (const [label, value] of [['Nombre de quien recibe', 'Cliente de laboratorio'], ['Calle y número', 'Av. Laboratorio 100'], ['Ciudad', 'Guadalajara'], ['Estado', 'Jalisco'], ['Código postal', '44100']]) await page.getByLabel(label).fill(value)
      await settle(page)
      await page.screenshot({ path: resolve(shots, `flow-cart-${width}.png`), fullPage: true })
      await page.getByRole('button', { name: 'Pagar' }).click()
      await page.waitForURL((u) => u.href.startsWith(`${PAY}/pay/`), { timeout: 30000 })
      await page.getByRole('button', { name: 'Pagar con tarjeta de prueba' }).click()
      await page.waitForURL((u) => u.pathname === '/gracias', { timeout: 30000 })
      await page.getByRole('heading', { name: 'Gracias por tu compra' }).waitFor({ timeout: 30000 })
      assert.equal(await page.getByText('No encontramos este pedido').count(), 0)
      assert.ok(await page.getByText(/Pedido n\.º \d+/).first().isVisible(), 'the confirmation shows the real order number and status')
      await settle(page)
      await page.screenshot({ path: resolve(shots, `flow-thanks-${width}.png`), fullPage: true })
      const number = new URL(page.url()).searchParams.get('pedido')
      await ctx.close()
      return { order: number }
    })
  }
}

try {
  if (phase === 'build') await build(); else await visit()
} finally {
  await browser.close()
  const out = { phase, engine, at: new Date().toISOString(), results, serverErrors, browserErrors, payments: 'simulated' }
  writeFileSync(resolve(output, 'results', `aurum-${phase}-${engine}.json`), JSON.stringify(out, null, 2))
  const failed = results.filter((r) => r.result !== 'passed').length
  console.log(`${results.length - failed}/${results.length} passed; server errors ${serverErrors.length}; browser errors ${browserErrors.length}`)
  process.exitCode = failed || serverErrors.length ? 1 : 0
}
