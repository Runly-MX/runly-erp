import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspectFile } from '../check-repository-privacy.mjs'
import { createHash } from 'node:crypto'

test('LAN assertion exceptions bind exact source lines and never exempt new data', () => {
  const entries = JSON.parse(readFileSync(new URL('../privacy-security-fixtures.json', import.meta.url), 'utf8')).entries
  for (const entry of entries) {
    const lines = readFileSync(new URL(`../../${entry.file}`, import.meta.url), 'utf8').split(/\r?\n/)
    const line = lines.find(line => createHash('sha256').update(line).digest('hex') === entry.lineSha256)
    assert.ok(line, `Stale reviewed assertion: ${entry.file}`)
    assert.deepEqual(inspectFile(entry.file, line), [])
    const unknown = [172, 30, 4, 5].join('.')
    assert.ok(inspectFile(entry.file, `${line} ${unknown}`).some(f => f.rule === 'non-example-ipv4'))
    assert.ok(inspectFile('docs/example.md', line).some(f => f.rule === 'non-example-ipv4'))
    assert.ok(inspectFile(entry.file, `${line}\n${unknown}`).some(f => f.rule === 'non-example-ipv4'))
  }
})

test('a complete dependency pin does not exempt addresses elsewhere', () => {
  const file = 'apps/content-worker/requirements.txt'
  const version = [4, 13, 0, 92].join('.')
  const pin = `opencv-python-headless==${version}`
  assert.deepEqual(inspectFile(file, `${pin} \\`), [])
  assert.equal(inspectFile(file, `${pin} # https://${version}`)[0].rule, 'non-example-ipv4')
  assert.equal(inspectFile('docs/example.md', pin)[0].rule, 'non-example-ipv4')
  assert.equal(inspectFile(file, `SERVER=${version}`)[0].rule, 'non-example-ipv4')
})

test('permite ejemplos reservados, loopback y emulador Android', () => {
  assert.deepEqual(inspectFile('docs/example.md', 'https://studio.supabase.example.com 192.0.2.10 203.0.113.2 127.0.0.1 10.0.2.2'), [])
  assert.deepEqual(inspectFile('.env.external.example', 'SUPABASE_SERVICE_ROLE_KEY='), [])
  assert.deepEqual(inspectFile('routes.js', 'app.get("/users/:id")'), [])
})

test('rechaza IP pública y privada, sin revelar su valor', () => {
  for (const ip of [[45, 12, 34, 56], [172, 30, 4, 5]].map((parts) => parts.join('.'))) {
    const findings = inspectFile('docs/example.md', `ssh deploy@${ip}`)
    assert.equal(findings[0].rule, 'non-example-ipv4')
    assert.equal(JSON.stringify(findings).includes(ip), false)
  }
})

test('rechaza dominios de infraestructura nuevos y datos personales', () => {
  const host = ['studio', 'customer', 'com'].join('.')
  assert.ok(inspectFile('docs/guide.md', `https://${host}`).some((f) => f.rule === 'infrastructure-domain'))
  const email = 'someone@' + 'gmail.com'
  assert.equal(inspectFile('docs/guide.md', email)[0].rule, 'personal-email')
  const path = ['C:', 'Users', 'someone', 'project'].join('/')
  assert.equal(inspectFile('docs/guide.md', path)[0].rule, 'personal-workstation-path')
})

test('rechaza archivos privados y credenciales reconocibles', () => {
  for (const file of ['.env.production', 'infra/.env.external', '.mcp.json', 'credentials.pem', 'docs/private/ops.md']) {
    assert.ok(inspectFile(file, '').length > 0)
  }
  const credential = 'gh' + 'p_' + 'A'.repeat(36)
  assert.equal(inspectFile('docs/guide.md', credential)[0].rule, 'credential-pattern')
})

test('SSRF protocol constants have an exact exception, never arbitrary infrastructure', () => {
  const policy = 'apps/api/src/services/catalog/catalog-download.js'
  const reserved = ['169', '254', '169', '254'].join('.')
  assert.deepEqual(inspectFile(policy, reserved), [])
  assert.equal(inspectFile('docs/example.md', reserved)[0].rule, 'non-example-ipv4')
  const real = ['172', '30', '4', '5'].join('.')
  assert.equal(inspectFile(policy, real)[0].rule, 'non-example-ipv4')
  const inventoryFixture = 'apps/api/src/services/__tests__/inventory-item-import-service.test.js'
  assert.deepEqual(inspectFile(inventoryFixture, reserved), [])
  assert.equal(inspectFile(inventoryFixture, real)[0].rule, 'non-example-ipv4')
})

test('las excepciones SSRF conservan los casos adversariales sin permitir otros destinos', () => {
  const files = [
    'apps/api/src/routes/notes/append-images.js',
    'apps/api/src/services/automation-http-service.js',
    'apps/api/src/routes/notes/__tests__/append-images.test.js',
    'apps/api/src/routes/notes/__tests__/append-to-note.test.js',
    'apps/api/src/services/__tests__/automation-http-service.test.js',
    'apps/api/src/services/__tests__/growth-monitor.test.js',
    'apps/api/src/services/catalog/__tests__/catalog-security.test.js',
  ]
  const unknown = [172, 30, 4, 5].join('.')
  for (const file of files) {
    const content = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
    assert.deepEqual(inspectFile(file, content), [], file)
    assert.equal(inspectFile(file, unknown)[0].rule, 'non-example-ipv4', file)
    assert.equal(inspectFile(file, 'gh' + 'p_' + 'A'.repeat(36))[0].rule, 'credential-pattern', file)
  }
  const fixtureAddress = [93, 184, 216, 34].join('.')
  assert.equal(inspectFile('docs/example.md', fixtureAddress)[0].rule, 'non-example-ipv4')
  assert.equal(inspectFile(files[0], fixtureAddress)[0].rule, 'non-example-ipv4')
})

test('la atribución OFL se conserva exactamente y no permite otros correos', () => {
  const file = 'apps/desktop/public/studio-fonts/raleway-OFL.txt'
  const content = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
  const email = 'someone@' + 'gmail.com'
  assert.deepEqual(inspectFile(file, content), [])
  assert.equal(inspectFile('docs/example.md', content)[0].rule, 'personal-email')
  assert.equal(inspectFile(file, `${content}\n${email}`)[0].rule, 'personal-email')
  assert.equal(inspectFile(file, content.replace(/\([^)]*\)/, `(${email})`))[0].rule, 'personal-email')
})

test('la comprobación staged lee el índice, aunque el archivo de trabajo esté limpio', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'runly-privacy-test-'))
  const cli = fileURLToPath(new URL('../check-repository-privacy.mjs', import.meta.url))
  try {
    execFileSync('git', ['init', '-q', cwd])
    const ip = [45, 12, 34, 56].join('.')
    writeFileSync(join(cwd, 'guide.md'), `ssh deploy@${ip}`)
    execFileSync('git', ['add', 'guide.md'], { cwd })
    writeFileSync(join(cwd, 'guide.md'), 'https://example.com')
    assert.throws(() => execFileSync(process.execPath, [cli, '--staged'], { cwd, stdio: 'pipe' }), (error) => {
      assert.equal(error.status, 1)
      assert.match(error.stderr.toString(), /guide.md:1: non-example-ipv4/)
      assert.equal(error.stderr.toString().includes(ip), false)
      return true
    })
    assert.doesNotThrow(() => execFileSync(process.execPath, [cli], { cwd, stdio: 'pipe' }))
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('los textos de licencia de terceros se conservan verbatim solo en sus líneas registradas', () => {
  const file = 'docs/THIRD_PARTY_LICENSE_TEXTS.md'
  const content = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
  assert.deepEqual(inspectFile(file, content), [])
  assert.equal(inspectFile('docs/other.md', content)[0].rule, 'personal-email') // the exemption belongs to this file only
  const line = content.split(/\r?\n/).find((l) => /@(?:gmail|hotmail|outlook|yahoo)\./i.test(l))
  assert.ok(line, 'the collected texts keep at least one authentic attribution line')
  assert.equal(inspectFile(file, content.replace(line, line.replace(/[^\s<(]+@/, 'someone@'))).length > 0, true) // an altered line is a finding
  assert.equal(inspectFile(file, `${content}\nsomeone@` + 'gmail.com')[0].rule, 'personal-email')
})
