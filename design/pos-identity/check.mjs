#!/usr/bin/env node
// Drives a whole sale in each concept, opened straight from disk: scan, weight, promotion, keyboard, mixed payment, offline rule.
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
const url = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'public/app.html')).href
const browser = await chromium.launch()
for (const c of ['air', 'studio', 'flow']) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } }), errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const total = () => page.locator('.cart .sum-total strong').innerText(), key = (k) => page.keyboard.press(k), screen = () => page.locator('.app').getAttribute('data-screen')
  await page.goto(`${url}?c=${c}&s=login`)
  for (const k of '735204') await page.locator('.lg-pin .keypad button', { hasText: k }).first().click()
  await page.waitForSelector('.sale')
  await key('F4'); assert.equal(await total(), '$0.00'); await page.getByText('1 en espera').click(); assert.equal(await total(), '$443.97')
  await key('F2'); await page.keyboard.type('7501055305'); await key('Enter'); assert.equal(await total(), '$455.97') // third water: 3 por $50
  await key('F2'); await page.keyboard.type('queso'); await key('Enter'); await page.waitForSelector('dialog[open]'); await key('Enter'); assert.equal(await total(), '$623.28')
  await key('F2'); await key('ArrowUp'); await key('Delete'); await page.getByText('Deshacer').click(); assert.equal(await total(), '$623.28')
  await page.locator('.customer').first().click(); await page.getByRole('button', { name: /Lucía/ }).click()
  await key('F9'); await page.waitForSelector('#amount'); await page.keyboard.type('300'); await key('Enter') // partial cash
  assert.equal(await page.locator('.ch-due strong').innerText(), '$323.28'); assert.equal(await page.getByRole('radio', { name: 'Tarjeta' }).getAttribute('aria-checked'), 'true')
  await key('Enter'); assert.equal(await screen(), 'done'); assert.match(await page.locator('.receipt').innerText(), /Cliente: Lucía Ferrer[\s\S]*Efectivo[\s\S]*\$300\.00[\s\S]*Tarjeta[\s\S]*\$323\.28/)
  await page.goto(`${url}?c=${c}&s=charge&net=off`); assert.equal(await page.getByRole('radio', { name: 'Tarjeta' }).isDisabled(), true)
  assert.deepEqual(errors, []); await page.close(); console.log(`${c}: venta completa correcta`)
}
await browser.close()
