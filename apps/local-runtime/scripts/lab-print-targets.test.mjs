import { test } from 'node:test'
import assert from 'node:assert/strict'
import { authorizedSpoolerPrinter, LAB_SINK_PRINTER } from './lab-print-targets.mjs'

// The printers of the development machine where the defect was observed: OneNote is installed AND the Windows default.
const machine = [
  { name: 'Microsoft Print to PDF', driver: 'Microsoft Print To PDF', port: 'PORTPROMPT:', default: false, needsDialog: true },
  { name: 'OneNote (Desktop)', driver: 'Send to Microsoft OneNote 16 Driver', port: 'nul:', default: true, needsDialog: false },
]

test('OneNote is installed but nothing is selected without an explicit authorization', () => {
  assert.deepEqual(Object.keys(authorizedSpoolerPrinter(machine, {})), ['skip'])
})

test('a missing authorized printer aborts instead of substituting one', () => {
  assert.throws(() => authorizedSpoolerPrinter(machine, { RUNLY_LAB_SPOOLER_PRINTER: 'Runly Lab Thermal' }), /LAB_PRINTER_NOT_FOUND/)
})

test('OneNote is refused even when named, the default printer is never a fallback', () => {
  assert.throws(() => authorizedSpoolerPrinter(machine, { RUNLY_LAB_SPOOLER_PRINTER: 'OneNote (Desktop)' }), /OneNote/)
  const other = [...machine.map((p) => ({ ...p, driver: p.name === 'OneNote (Desktop)' ? 'Generic / Text Only' : p.driver, name: p.name === 'OneNote (Desktop)' ? 'Lab default' : p.name })), { name: 'Runly Lab Thermal', driver: 'Generic / Text Only', port: 'LAB:', default: false }]
  assert.throws(() => authorizedSpoolerPrinter(other, { RUNLY_LAB_SPOOLER_PRINTER: 'Lab default' }), /Windows default/)
  assert.equal(authorizedSpoolerPrinter(other, { RUNLY_LAB_SPOOLER_PRINTER: 'Runly Lab Thermal' }).printer.name, 'Runly Lab Thermal')
})

test('the sink destination is not a printer of this machine', () => {
  assert.ok(!machine.some((p) => p.name === LAB_SINK_PRINTER))
})
