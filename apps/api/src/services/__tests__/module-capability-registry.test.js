import test from 'node:test'
import assert from 'node:assert/strict'
import { createCapabilityRegistryService } from '../module-capability-registry-service.js'
import { capabilityDescriptor, listCapabilityDescriptors } from '@runly/module-engine/contracts'

const prisma = ({ installed = ['runly.contacts', 'runly.notifications'], disabledFor = [], grants = [] } = {}) => ({
  runlyModule: { findMany: async () => installed.map((key) => ({ id: `id:${key}`, key })) },
  companyModule: { findMany: async () => disabledFor.map((key) => ({ moduleId: `id:${key}` })) },
  moduleServiceGrant: { findMany: async () => grants.map((serviceKey) => ({ serviceKey })) },
})
const byKey = (list, key) => list.find((item) => item.key === key)

test('descriptors project the shared contracts: provider, version, kind, effects, schema, permission', () => {
  const send = capabilityDescriptor('runly.notifications:notifications.send')
  assert.deepEqual([send.provider, send.operation, send.version, send.kind], ['runly.notifications', 'notifications.send', 1, 'write'])
  assert.deepEqual(send.effects, ['writes', 'notifies'])
  assert.ok(send.input.userIds && send.input.title && send.output.includes('sent'))
  assert.equal(capabilityDescriptor('runly.contacts:contacts.read').kind, 'read')
  assert.equal(capabilityDescriptor('runly.contacts:contacts.search').kind, 'search')
  assert.equal(capabilityDescriptor('no.existe:x'), null)
  assert.equal(listCapabilityDescriptors().length, listCapabilityDescriptors().filter((d) => d.version === 1 && d.requires.module === d.provider).length)
})

test('the registry marks what is available in THIS company for THIS module and caller', async () => {
  const grants = ['runly.contacts:contacts.read', 'runly.contacts:contacts.create']
  const tenant = { isAdmin: false, permissionSet: new Set(['contacts.contacts.read']) }
  const list = await createCapabilityRegistryService({ prisma: prisma({ grants }) }).list({ companyId: 'c1', moduleKey: 'custom.x', tenant })
  assert.equal(byKey(list, 'runly.contacts:contacts.read').state, 'available')
  assert.equal(byKey(list, 'runly.contacts:contacts.create').state, 'no_permission')
  assert.equal(byKey(list, 'runly.contacts:contacts.search').state, 'not_granted')
  assert.equal(byKey(list, 'runly.fleet:vehicles.create').state, 'provider_missing', 'its module is not installed')
  assert.ok(byKey(list, 'runly.fleet:vehicles.create').reason.includes('runly.fleet'))
  const off = await createCapabilityRegistryService({ prisma: prisma({ grants, disabledFor: ['runly.contacts'] }) }).list({ companyId: 'c1', moduleKey: 'custom.x', tenant: { isAdmin: true } })
  assert.equal(byKey(off, 'runly.contacts:contacts.read').state, 'provider_missing', 'disabled for the company counts as missing')
  const admin = await createCapabilityRegistryService({ prisma: prisma({ grants }) }).list({ companyId: 'c1', moduleKey: 'custom.x', tenant: { isAdmin: true } })
  assert.equal(byKey(admin, 'runly.contacts:contacts.create').state, 'available')
})

test('grantable is only offered to publishers who can authorize (admin or core.modules.manage), never grants anything', async () => {
  const run = (tenant, grants = []) => createCapabilityRegistryService({ prisma: prisma({ grants }) }).list({ companyId: 'c1', moduleKey: 'custom.x', tenant })
  const key = 'runly.contacts:contacts.search'
  const manager = byKey(await run({ isAdmin: false, permissionSet: new Set(['core.modules.manage', 'contacts.contacts.read']) }), key)
  assert.equal(manager.state, 'not_granted')
  assert.equal(manager.grantable, true)
  const plain = byKey(await run({ isAdmin: false, permissionSet: new Set(['contacts.contacts.read']) }), key)
  assert.equal(plain.state, 'not_granted')
  assert.equal(plain.grantable, undefined)
  const granted = byKey(await run({ isAdmin: true }, [key]), key)
  assert.equal(granted.state, 'available')
  assert.equal(granted.grantable, undefined)
})
