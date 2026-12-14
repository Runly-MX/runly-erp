import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePeriods, refersToMine, refersToPrevious, semanticsHint } from '../mirai-semantics.js';

const now = new Date(2026, 11, 14); // 14 Dec 2026

test('periods: this month, previous month across a year boundary, month names and accents', () => {
  assert.deepEqual(resolvePeriods('compras de este mes', now), [{ label: 'este mes', from: '2026-12-01', to: '2026-12-31' }]);
  assert.deepEqual(resolvePeriods('el mes pasado', new Date(2026, 0, 10)), [{ label: 'mes anterior', from: '2025-12-01', to: '2025-12-31' }]);
  assert.deepEqual(resolvePeriods('inventarios que registré en Noviembre', now), [{ label: 'noviembre 2026', from: '2026-11-01', to: '2026-11-30' }]);
  assert.deepEqual(resolvePeriods('en agosto y noviembre', new Date(2026, 6, 1)).map((p) => p.label), ['agosto 2025', 'noviembre 2025']);
  assert.deepEqual(resolvePeriods('cuantos switches tengo', now), []);
});

test('mine and previous-result references; the hint stays null when nothing applies', () => {
  assert.ok(refersToMine('¿Cuáles son mis tareas pendientes?') && !refersToMine('tareas del proyecto'));
  assert.ok(refersToPrevious('De esos equipos, excluye los dados de baja') && !refersToPrevious('muestra equipos'));
  assert.equal(semanticsHint('cuantos switches tengo', now), null);
  assert.match(semanticsHint('mis tareas de este mes', now), /mis.*usuario autenticado/s);
});

test('"mis tareas" names the capability input that means the authenticated user', () => {
  assert.match(semanticsHint('cuales son mis tareas pendientes', new Date(2026, 11, 14)), /projects_list_tasks.*"assignee":"yo"/);
});
