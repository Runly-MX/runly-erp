// Events a module declares and emits (definition.customEvents[]), contract version 1.
//   { key, label, description?, version: 1, payload: { <name>: 'text' | 'number' | 'boolean' | 'date' } }
// The full name is "<moduleKey>:<key>" (namespaced by the producer, so it can never collide with an official event
// or impersonate another module). Emission is an action step ({ op: 'emit', event, payload }) written to the outbox in
// the SAME transaction as the mutation: a rolled back change emits nothing. Other modules subscribe with an
// automation trigger { type: 'event', event: '<moduleKey>:<key>', fields: [...] } and receive at-least-once delivery.
import { DOMAIN_EVENTS } from '@runly/module-engine/contracts'

export const CUSTOM_EVENT_VERSION = 1
export const MAX_CUSTOM_EVENTS = 10
export const MAX_EVENT_FIELDS = 20
export const EVENT_FIELD_TYPES = ['text', 'number', 'boolean', 'date']
export const CUSTOM_EVENT_NAME = /^(?!(?:runly|atlas|core|system|identity)\.)[a-z][a-z0-9]*\.[a-z][a-z0-9_]*:[a-z][a-z0-9_]{1,40}$/
const KEY = /^[a-z][a-z0-9_]{1,40}$/
const FIELD = /^[a-z][a-z0-9_]{0,30}$/
const diagnostic = (path, code, message) => ({ path, code, message, severity: 'error' })

export const customEventName = (moduleKey, key) => `${moduleKey}:${key}`

export function validateCustomEvents(definition, errors) {
  const list = definition.customEvents
  if (list === undefined) return
  if (!Array.isArray(list) || list.length > MAX_CUSTOM_EVENTS) { errors.push(diagnostic('customEvents', 'INVALID_CUSTOM_EVENTS', `customEvents must be a list of at most ${MAX_CUSTOM_EVENTS} events.`)); return }
  const keys = new Set()
  list.forEach((event, index) => {
    const base = `customEvents[${index}]`
    if (!event || typeof event !== 'object' || Array.isArray(event)) { errors.push(diagnostic(base, 'INVALID_CUSTOM_EVENTS', 'An event must be an object.')); return }
    if (!KEY.test(event.key ?? '') || keys.has(event.key)) errors.push(diagnostic(`${base}.key`, 'INVALID_EVENT_KEY', 'The event key is unique, lowercase snake_case (2-41 characters).'))
    keys.add(event.key)
    const name = customEventName(definition.key ?? '', event.key ?? '')
    if (Object.hasOwn(DOMAIN_EVENTS, name) || !CUSTOM_EVENT_NAME.test(name)) errors.push(diagnostic(`${base}.key`, 'EVENT_NAME_RESERVED', 'The event name collides with an official event or is not a valid module event name.'))
    if (!String(event.label ?? '').trim() || String(event.label).length > 80) errors.push(diagnostic(`${base}.label`, 'INVALID_EVENT_LABEL', 'The event needs a name of up to 80 characters.'))
    if (event.version !== undefined && event.version !== CUSTOM_EVENT_VERSION) errors.push(diagnostic(`${base}.version`, 'INVALID_EVENT_VERSION', `Only version ${CUSTOM_EVENT_VERSION} is supported.`))
    const payload = event.payload ?? {}
    const names = Object.keys(payload)
    if (typeof payload !== 'object' || Array.isArray(payload) || names.length > MAX_EVENT_FIELDS) { errors.push(diagnostic(`${base}.payload`, 'INVALID_EVENT_PAYLOAD', `payload is an object of at most ${MAX_EVENT_FIELDS} typed fields.`)); return }
    for (const field of names) if (!FIELD.test(field) || !EVENT_FIELD_TYPES.includes(payload[field])) errors.push(diagnostic(`${base}.payload.${field}`, 'INVALID_EVENT_PAYLOAD', `Field names are lowercase snake_case and types are ${EVENT_FIELD_TYPES.join(', ')}.`))
  })
}

// Names the manifest announces in events.emits.
export const customEventNames = (definition) => (definition.customEvents ?? []).map((event) => customEventName(definition.key, event.key))

// Declared payload of one event, keyed by its full name, for the runner.
export function customEventRuntime(definition) {
  return Object.fromEntries((definition.customEvents ?? []).map((event) => [event.key, { name: customEventName(definition.key, event.key), version: CUSTOM_EVENT_VERSION, payload: event.payload ?? {} }]))
}
