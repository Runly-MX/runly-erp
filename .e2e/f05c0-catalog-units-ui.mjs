// F05-C0: catalog unit-of-sale configuration in a real browser against the working tree (disposable stack).
//   node .e2e/f05c0-catalog-units-ui.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { bootPurchasesStack } from './lib/purchases-stack.mjs';

const s = await bootPurchasesStack({ keep: process.argv.includes('--keep') });
let failed = false;
try {
  await s.q(`UPDATE runly_module SET enabled = true, status = 'INSTALLED' WHERE key IN ('runly.catalog','runly.pos')`);
  const company = await s.createCompany('Unidades');
  const role = await s.createRole(company, 'admin', '%');
  const user = await s.createUser('unidades@example.test', 'Unidades-2026!', [[company, role]]);
  const token = await s.login(user);
  const raw = s.client(token, company);
  const api = (method, path, data) => raw(method, path, data, method === 'GET' ? {} : { 'Idempotency-Key': randomUUID() });
  const make = async (name, extra = {}) => { const r = await api('POST', '/catalog/products', { name, slug: name.toLowerCase().replace(/\W+/g, '-'), price: 89.9, currency: 'MXN', track_stock: true, ...extra }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.data; };
  const fresh = await make('Manzana');
  const history = await make('Cafe', { stock: 3 });
  const { page } = await s.open(user, company);

  // 1. Configure a product by weight from the screen.
  await page.goto(`${s.urls.web}/app/m/runly.catalog/${fresh.id}`);
  await page.getByRole('tab', { name: /Venta/ }).click();
  await page.getByText('Unidad de venta').waitFor();
  await page.getByRole('button', { name: 'Unidad', exact: true }).click();
  await page.getByRole('option', { name: /Kilogramo/ }).click();
  await page.getByLabel('Cantidad mínima').fill('0.050');
  await page.getByLabel('Incremento permitido').fill('0.010');
  const example = await page.getByTestId('unit-example').innerText();
  assert.match(example, /kilogramo/); assert.match(example, /0\.050 kg, 0\.060 kg, 0\.100 kg/);
  assert.match(await page.getByText(/Precio por kilogramo/).first().innerText(), /Precio por kilogramo/);
  await page.screenshot({ path: '.artifacts/f05c0-catalog-unit-config.png', fullPage: false });
  await page.getByRole('button', { name: /Guardar precio y códigos/ }).click();
  await page.getByText('Cambios guardados').first().waitFor({ timeout: 15000 });
  const saved = (await api('GET', `/catalog/products/${fresh.id}`)).body.data;
  assert.equal(saved.quantity_unit, 'KG'); assert.equal(Number(saved.quantity_min), 0.05); assert.equal(Number(saved.quantity_step), 0.01);

  // 2. Invalid values are refused in the screen and again by the API.
  await page.getByLabel('Cantidad mínima').fill('0.0555');
  await page.getByRole('button', { name: /Guardar precio y códigos/ }).click();
  await page.getByText(/hasta 3 decimales/).waitFor();
  await page.getByLabel('Cantidad mínima').fill('0.005');
  await page.getByRole('button', { name: /Guardar precio y códigos/ }).click();
  await page.getByText(/no puede ser menor que el incremento/).waitFor();
  for (const bad of [{ quantity_min: '0.0555' }, { quantity_unit: 'GRAM' }, { quantity_min: '0.005', quantity_step: '0.010' }, { quantity_unit: 'PIECE', quantity_min: '0.5', quantity_step: '0.5' }]) {
    const rev = (await api('GET', `/catalog/products/${fresh.id}`)).body.data.revision;
    const r = await api('PATCH', `/catalog/products/${fresh.id}`, { ...bad, expectedVersion: rev });
    assert.ok([400, 422].includes(r.status), `${JSON.stringify(bad)} -> ${r.status} ${JSON.stringify(r.body)}`);
  }

  // 3. A product with stock/history cannot change unit: disabled in the screen, 409 in the API.
  await page.goto(`${s.urls.web}/app/m/runly.catalog/${history.id}`);
  await page.getByRole('tab', { name: /Venta/ }).click();
  await page.getByText('Unidad de venta').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Unidad', exact: true }).isDisabled(), true);
  await page.getByText(/Ya tiene movimientos o ventas/).waitFor();
  const lockedRev = (await api('GET', `/catalog/products/${history.id}`)).body.data.revision;
  const locked = await api('PATCH', `/catalog/products/${history.id}`, { quantity_unit: 'KG', quantity_min: '0.050', quantity_step: '0.010', expectedVersion: lockedRev });
  assert.equal(locked.status, 409, JSON.stringify(locked.body)); assert.equal(locked.body.error?.code ?? locked.body.code, 'UNIT_LOCKED');
  await page.screenshot({ path: '.artifacts/f05c0-catalog-unit-locked.png' });
  assert.deepEqual(s.errors, [], 'no page or 5xx errors');
  console.log('CATALOG UI OK');
} catch (e) { failed = true; console.error(e.stack ?? e.message); }
finally { await s.close().catch((e) => console.error('cleanup', e.message)); }
process.exit(failed ? 1 : 0);
