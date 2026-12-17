#!/usr/bin/env node
// Drives whole sales from disk: scan, weight, promotion, both modes, customer prices, the five payment methods, waiting transfer, offline card, lab.
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
const PUB = join(dirname(fileURLToPath(import.meta.url)), 'public'), url = pathToFileURL(join(PUB, 'app.html')).href
const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1366, height: 768 } }), errors = []
page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && errors.push(m.text())); page.on('request', (r) => /^https?:/.test(r.url()) && errors.push(r.url()))
const total = () => page.locator('.side .sum-total strong').innerText(), due = () => page.locator('.due strong').innerText(), key = (k) => page.keyboard.press(k), type = (t) => page.keyboard.type(t), at = () => page.locator('.app').getAttribute('data-screen'), radio = (name) => page.getByRole('radio', { name })
const step = (t) => console.log(`bien: ${t}`)

await page.goto(`${url}?s=login`)
for (const k of '735204') await page.locator('.lg-pin .keypad button', { hasText: k }).first().click()
await page.waitForSelector('.sale'); await key('F4'); assert.equal(await total(), '$0.00'); await page.getByText('1 en espera').click(); assert.equal(await total(), '$443.97'); step('entrada y venta en espera')
await key('F2'); await type('7501055305'); await key('Enter'); assert.equal(await total(), '$455.97') // third water: 3 por $50
await key('F2'); await type('queso'); await key('Enter'); await page.waitForSelector('dialog[open]'); await key('Enter'); assert.equal(await total(), '$623.28')
await key('F2'); await key('ArrowUp'); await key('Delete'); await page.getByText('Deshacer').click(); assert.equal(await total(), '$623.28'); step('lector, peso, promoción y deshacer')
await radio('Mostrador').click(); assert.equal(await total(), '$623.28'); await type('7501055305'); await key('Enter'); assert.equal(await total(), '$642.28'); await key('F2'); await key('-'); assert.equal(await total(), '$623.28')
await radio('Visual').click(); assert.equal(await total(), '$623.28'); step('los dos modos comparten la venta')

await page.locator('.customer').click(); await type('luna'); await key('Enter'); await page.waitForSelector('dialog', { state: 'detached' }); const may = await total(); assert.notEqual(may, '$623.28'); step(`cliente de mayoreo: ${may}`)
await key('F8'); assert.equal(await at(), 'charge'); await radio(/Puntos/).click(); await page.locator('#amount').fill('100'); await key('Enter')
await radio(/Crédito/).click(); await page.locator('#amount').fill('100'); await key('Enter')
await radio('Transferencia').click(); await page.locator('#amount').fill('100'); await page.getByLabel('Referencia').fill('771'); await key('Enter')
await radio('Efectivo').click(); await page.locator('#amount').fill('50'); await key('Enter')
assert.equal(await page.locator('.paid li').count(), 4); assert.match(await page.locator('.books').innerText(), /Confirmado\s+\$250\.00\s+Por verificar\s+\$100\.00/)
await radio('Tarjeta').click(); await key('Enter'); assert.equal(await at(), 'charge') // no authorization, no payment
await page.getByLabel('Autorización').fill('084213'); await key('Enter'); assert.equal(await at(), 'charge'); assert.equal(await due(), '$100.00'); assert.equal(await page.locator('.ch-foot .btn').isDisabled(), true)
await key('Escape'); assert.equal(await page.locator('.customer').isDisabled(), true); await page.locator('.tile').first().click(); assert.match(await total(), /^\$100\.00$/) // a sale with payments cannot change
await key('F9'); await page.getByRole('button', { name: 'Ya la recibí' }).click(); assert.equal(await at(), 'done'); assert.match(await page.locator('.receipt').innerText(), /Cafetería Luna[\s\S]*Puntos[\s\S]*Crédito[\s\S]*Transferencia[\s\S]*Efectivo[\s\S]*Tarjeta/); step('cinco formas de pago en una venta; la transferencia la cierra al verificarse')

await page.goto(`${url}?s=charge&net=off&cust=luna`); assert.equal(await radio(/Crédito/).isDisabled(), true); assert.equal(await radio(/Puntos/).isDisabled(), true)
await radio('Tarjeta').click(); await page.getByLabel('Autorización').fill('9'); await key('Enter'); if (await at() === 'charge') { await page.getByLabel('Autorización').fill('084213'); await key('Enter') }
assert.equal(await at(), 'done'); assert.match(await page.locator('.done-main').innerText(), /Por conciliar/); step('tarjeta sin internet queda por conciliar; crédito y puntos no se ofrecen')

await page.goto(pathToFileURL(join(PUB, 'lab.html')).href); const app = page.frameLocator('#app'); await app.locator('.sale').waitFor()
await page.locator('[name=mode][value=counter]').check(); await app.locator('.sale[data-mode=counter]').waitFor(); await page.locator('#scan').click()
await app.locator('.side .sum-total strong', { hasText: '$455.97' }).waitFor({ timeout: 5000 }) // third water
await page.locator('#photos').setInputFiles(join(PUB, 'photos/te.webp')); await app.locator('.pic img[src^="data:"]').first().waitFor(); step('laboratorio: modo, lector y fotos propias')
await page.goto(pathToFileURL(join(PUB, 'index.html')).href); const broken = await page.evaluate(async () => { const b = []; for (const t of ['dark', '']) { document.querySelector(`[name=t][value="${t}"]`).click(); for (const i of document.images) { const n = new Image(); n.src = i.src; await n.decode().catch(() => b.push(i.src)) } } return b }); assert.deepEqual(broken, []); step('galería sin imágenes rotas')
assert.deepEqual(errors, []); await browser.close()
