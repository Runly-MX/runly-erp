import test from 'node:test'
import assert from 'node:assert/strict'
import { readUrlFilters, writeUrlFilters, searchAction } from './urlFilters.js'

const sorts = [{ value: '' }, { value: 'price-asc' }]
test('URL filters are read only when valid', () => {
  assert.deepEqual(readUrlFilters('?category=anillos&q=%20oro%20&sort=price-asc&page=3&stock=1&brand=Aurum', { sorts }), { category: 'anillos', brand: 'Aurum', search: 'oro', sort: 'price-asc', page: 3, inStock: true })
  assert.deepEqual(readUrlFilters('?category=Anillos;drop&sort=evil&page=-2&stock=yes', { sorts }), {})
  assert.deepEqual(readUrlFilters('', { sorts }), {})
})
test('writing keeps foreign keys (the product ?p=) and drops defaults', () => {
  assert.equal(writeUrlFilters('?p=aro&category=x', { category: 'collares', search: '', brand: '', sort: '', page: 1, inStock: false }), '?p=aro&category=collares')
  assert.equal(writeUrlFilters('?category=x', { category: '', search: '', brand: '', sort: '', page: 1, inStock: false }), '')
  assert.equal(writeUrlFilters('', { category: '', search: 'oro', brand: '', sort: 'price-asc', page: 2, inStock: true }), '?q=oro&sort=price-asc&page=2&stock=1')
})
test('offers: ?oferta=1 only, and clearing it removes the key', () => {
  assert.deepEqual(readUrlFilters('?oferta=1&category=hogar', { sorts }), { category: 'hogar', onSale: true })
  assert.deepEqual(readUrlFilters('?oferta=si', { sorts }), {})
  assert.equal(writeUrlFilters('?oferta=1&category=hogar', { category: 'hogar', search: '', brand: '', sort: '', page: 1, inStock: false, onSale: false }), '?category=hogar')
})

test('a search form only targets a page of the same site', () => {
  assert.equal(searchAction('/buscar'), '/buscar')
  assert.equal(searchAction(' /catalogo '), '/catalogo')
  for (const bad of ['https://otro.example/buscar', '//otro.example', 'javascript:alert(1)', '/buscar?q=x', '', null]) assert.equal(searchAction(bad), '/buscar')
})
