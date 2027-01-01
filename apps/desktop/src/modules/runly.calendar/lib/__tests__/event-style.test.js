import test from 'node:test'
import assert from 'node:assert/strict'
import { eventColors, inkOn } from '../event-style.js'

test('light colours get dark text and dark colours white text', () => {
  assert.equal(inkOn('#F59E0B'), '#0f172a')
  assert.equal(inkOn('#4F46E5'), '#ffffff')
  assert.equal(inkOn('rojo'), '#ffffff')
})

test('the calendar dot only shows when the event has a different colour', () => {
  assert.deepEqual(eventColors({ color: '#FF0000', calendar: { color: '#00ff00' } }), { color: '#FF0000', calendarColor: '#00ff00' })
  assert.deepEqual(eventColors({ color: '#00FF00', calendar: { color: '#00ff00' } }), { color: '#00ff00', calendarColor: null })
})
