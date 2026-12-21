#!/usr/bin/env node
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reviewedSecretConfig } from './lib/secret-fixtures.mjs'

// Fingerprints avoid repeating previously removed deployment names in this policy.
const privateDomains = new Set([
  '7698bb0b45555209f94cba1d2edf04c151ffc954f765ed65f999237d76f7f517',
  'c3c4eaad5a54854cd33ae7b43e935948a1b1f6bb2d46cf19737fe7404257375f',
  'a0417ebdf4d646fd1c239d30365586d337f7bd9add5e508fffc2b291b37bb449',
])
const brandingFiles = new Set([
  'packages/ui/src/components/BrandFooter.jsx',
  'packages/ui/src/components/ModuleSidebar.jsx',
])
const hash = (value) => createHash('sha256').update(value).digest('hex')
const securityFixtures = JSON.parse(readFileSync(new URL('./privacy-security-fixtures.json', import.meta.url), 'utf8')).entries
const reviewedSecurityLines = new Set(securityFixtures.map(row => `${row.file}:${row.lineSha256}`))
const thirdParty = (() => {
  try {
    const j = JSON.parse(readFileSync(new URL('./privacy-third-party-attribution.json', import.meta.url), 'utf8'))
    return { file: j.file, lines: new Set(j.lineSha256) }
  } catch { return { file: null, lines: new Set() } }
})()
// Reviewed SSRF classification constants and adversarial fixtures, never connection
// defaults. Keep each exception bound to its exact file and address.
const ssrfAddresses = new Map([
  // Injected DNS/request stubs need public sentinels: RFC 5737 addresses are
  // deliberately denied by isPublicAddress. These fixtures never connect to them.
  ['apps/api/src/services/__tests__/growth-monitor.test.js', new Set([[93, 184, 216, 34], [93, 184, 216, 35], [8, 8, 8, 8]].map(parts => parts.join('.')))],
  ['apps/api/src/routes/notes/append-images.js', new Set([[10, 0, 0, 0], [100, 64, 0, 0], [169, 254, 0, 0], [172, 16, 0, 0], [192, 0, 0, 0], [192, 168, 0, 0], [198, 18, 0, 0], [224, 0, 0, 0], [255, 255, 255, 255]].map(parts => parts.join('.')))],
  ['apps/api/src/services/automation-http-service.js', new Set([[10, 0, 0, 0], [100, 64, 0, 0], [169, 254, 0, 0], [172, 16, 0, 0], [192, 0, 0, 0], [192, 168, 0, 0], [198, 18, 0, 0], [224, 0, 0, 0], [240, 0, 0, 0]].map(parts => parts.join('.')))],
  ['apps/api/src/routes/notes/__tests__/append-images.test.js', new Set([[93, 184, 216, 34], [10, 1, 2, 3], [172, 16, 0, 1], [172, 31, 255, 255], [192, 168, 1, 1], [169, 254, 169, 254], [100, 64, 0, 1], [224, 0, 0, 1], [255, 255, 255, 255], [8, 8, 8, 8], [172, 32, 0, 1], [100, 63, 0, 1], [10, 0, 0, 5]].map(parts => parts.join('.')))],
  ['apps/api/src/routes/notes/__tests__/append-to-note.test.js', new Set([[10, 0, 0, 9], [93, 184, 216, 34]].map(parts => parts.join('.')))],
  ['apps/api/src/services/__tests__/automation-http-service.test.js', new Set([[10, 1, 2, 3], [172, 20, 0, 1], [192, 168, 1, 5], [169, 254, 169, 254], [100, 64, 0, 1], [10, 0, 0, 1], [8, 8, 8, 8], [93, 184, 216, 34], [10, 0, 0, 5]].map(parts => parts.join('.')))],
  ['apps/api/src/services/catalog/__tests__/catalog-security.test.js', new Set([[8, 8, 8, 8]].map(parts => parts.join('.')))],
  // Trusted-proxy configuration: RFC 1918 / Docker default-network constants used as examples of an allowlist, never connected to.
  ['apps/api/src/lib/__tests__/client-ip.test.js', new Set([[10, 0, 0, 0], [10, 0, 0, 5], [172, 18, 0, 0], [172, 18, 0, 3]].map(parts => parts.join('.')))],
  ['docs/deployment/trusted-proxies.md', new Set([[10, 0, 0, 5], [172, 18, 0, 0]].map(parts => parts.join('.')))],
  ['infra/installer/lib/trusted-proxies.mjs', new Set([[10, 0, 0, 0]].map(parts => parts.join('.')))],
  ['infra/installer/lib/trusted-proxies.test.mjs', new Set([[10, 0, 0, 0], [10, 0, 0, 1], [10, 0, 0, 5], [10, 9, 0, 0], [172, 18, 0, 0]].map(parts => parts.join('.')))],
])
const reservedHost = (host) => /(?:^|\.)(?:example\.(?:com|net|org)|example|test|invalid|localhost)$/.test(host)

export function inspectFile(file, content) {
  const findings = []
  const add = (line, rule) => findings.push({ file, line, rule })
  if (/(?:^|\/)\.env(?:\.|$)/.test(file) && !/\.example$/.test(file)) add(1, 'private-env-file')
  if (/(?:^|\/)(?:\.mcp\.json|google-services\.json|[^/]*firebase-adminsdk[^/]*\.json)$|\.(?:pem|key|p12|pfx|jks|keystore|dump|backup)$|(?:^|\/)(?:\.secrets|\.codebase-memory|docs\/private)\//i.test(file)) add(1, 'private-artifact')
  if (content.includes('\0')) return findings
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    const number = index + 1
    // SVG path data can look like IPv4; it is geometry, not an address.
    const addressText = line.replace(/\bd=["'][^"']*["']/g, '')
    const reviewedSecurityLine = reviewedSecurityLines.has(`${file}:${hash(line)}`)
    for (const match of addressText.matchAll(/(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])/g)) {
      const ip = match[0], octets = ip.split('.').map(Number)
      if (octets.some((n) => n > 255)) continue
      if (/^(?:127\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.)/.test(ip) || ip === '0.0.0.0' || ip === '10.0.2.2') continue
      if (ssrfAddresses.get(file)?.has(ip)) continue
      // Exact reviewed assertion, not a file-wide/network-wide exemption. Any
      // edit (including another address on the same line) invalidates approval.
      if (reviewedSecurityLine) continue
      // A complete, exact dependency pin is a package version, not a host.
      // Do not exempt comments, URLs or other content in this requirements file.
      if (file === 'apps/content-worker/requirements.txt'
        && /^[A-Za-z0-9_.-]+==\d+\.\d+\.\d+\.\d+\s*\\?$/.test(line)
        && line.split('==')[1].trim().replace(/\s*\\$/, '') === ip) continue
      // This test specifically verifies rejection of public IPs and acceptance of LAN hosts.
      if (file === 'apps/desktop/src/native/__tests__/native-host.test.js' && ['8.8.' + '8.8', '192.168.' + '1.5'].includes(ip)) continue
      // Published reserved ranges in the SSRF deny policy and its adversarial
      // fixtures are protocol constants, not deployment addresses. Exact file
      // and value allowlist; arbitrary addresses remain findings.
      if (['apps/api/src/services/catalog/catalog-download.js', 'apps/api/src/services/catalog/__tests__/catalog-security.test.js', 'apps/api/src/services/__tests__/inventory-item-import-service.test.js', 'apps/api/src/mcp/client-ip.js', 'apps/api/src/mcp/__tests__/client-ip.test.js'].includes(file)
        && /^(?:10\.0\.0\.[01]|100\.64\.0\.0|169\.254\.(?:0\.0|169\.254)|172\.16\.0\.[01]|192\.0\.0\.0|192\.168\.(?:0\.0|0\.1)|198\.18\.0\.0|224\.0\.0\.0)$/.test(ip)) continue
      // Docker image tags (e.g. `supabase/postgres:17.6.1.136`) share the dotted-quad
      // shape of an IPv4 address; a letter-led `name:` immediately before rules those out.
      if (/[a-z][\w./-]*:$/i.test(addressText.slice(0, match.index))) continue
      add(number, 'non-example-ipv4')
    }
    for (const match of line.matchAll(/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}\b/gi)) {
      const host = match[0].toLowerCase()
      if (reservedHost(host)) continue
      const parts = host.split('.')
      const isPrivate = parts.some((_, i) => privateDomains.has(hash(parts.slice(i).join('.'))))
      const brandLink = brandingFiles.has(file) && privateDomains.has(hash(host)) && line.includes(`href="https://${host}"`)
      if (isPrivate && !brandLink) add(number, 'private-deployment-domain')
      if (host.split('.').length > 2 && /^(?:supabase|studio|db|office|erp|atlas|rtc)\./.test(host) && /\.(?:com|net|org|mx|co)$/.test(host)
        && !['supabase.com', 'db.prisma.io'].includes(host)
        && !/\.(?:tudominio|midominio|yourdomain)\./.test(host)) add(number, 'infrastructure-domain')
      if (host.endsWith('.supabase.co') && host !== 'your-project.supabase.co') add(number, 'supabase-project-domain')
    }
    // Preserve the upstream OFL copyright notice verbatim. Only this reviewed
    // line is exempt; other emails or any alteration still produce a finding.
    const ralewayAttribution = ['apps/desktop/public/studio-fonts/raleway-OFL.txt', 'apps/api/public/website-fonts/raleway-OFL.txt'].includes(file)
      && number === 1 && hash(line) === '2ae03d31fee8db801cb9d71227eee1db0fba49b62fe0c2f9649c57ee92d0be15'
    // Authentic third-party copyright lines in the generated license texts: exempt only the exact lines (by sha256)
    // recorded by scripts/generate-license-texts.mjs, in that one file. An edited line or any other address is still a finding.
    const thirdPartyAttribution = file === thirdParty.file && thirdParty.lines.has(hash(line))
    if (/\b[A-Z0-9._%+-]+@(?:gmail|hotmail|outlook|yahoo)\.[A-Z.]+\b/i.test(line) && !ralewayAttribution && !thirdPartyAttribution) add(number, 'personal-email')
    if (/[A-Za-z]:[/\\]Users[/\\](?!<|Public\b|USER\b|your-user\b|example\b)[^/\\\s`]+|(?<![\w/])\/Users\/(?!<|your-user\/|example\/)[^/\s`]+/.test(line)) add(number, 'personal-workstation-path')
    if (/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/.test(line)) add(number, 'private-key')
    if (/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16}|eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,})\b/.test(line)) add(number, 'credential-pattern')
  }
  return findings
}

export function checkRepository({ cwd = process.cwd(), staged = false, secrets = false } = {}) {
  const git = (args, options = {}) => execFileSync('git', args, { cwd, maxBuffer: 64 * 1024 * 1024, ...options })
  const args = staged ? ['ls-files', '-z'] : ['ls-files', '-z', '--cached', '--others', '--exclude-standard']
  const files = [...new Set(git(args).toString('utf8').split('\0').filter(Boolean))]
  const findings = [], snapshot = secrets ? mkdtempSync(join(tmpdir(), 'runly-privacy-')) : null
  const secretRules = secrets ? mkdtempSync(join(tmpdir(), 'runly-secret-rules-')) : null
  try {
    for (const file of files) {
      let data
      if (staged) data = git(['show', `:${file}`])
      else {
        try { data = readFileSync(join(cwd, file)) } catch (error) { if (error.code === 'ENOENT') continue; throw error }
      }
      findings.push(...inspectFile(file, data.toString('utf8')))
      if (snapshot) {
        const target = join(snapshot, file)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, data)
      }
    }
    // Never print the matched value or source line; CI logs are public too.
    for (const { file, line, rule } of findings) console.error(`${file}:${line}: ${rule} (valor oculto)`)
    let failed = findings.length > 0
    if (snapshot) {
      const config = join(secretRules, 'reviewed.toml')
      writeFileSync(config, reviewedSecretConfig({
        baseConfig: readFileSync(join(snapshot, '.gitleaks.toml'), 'utf8'),
        entries: JSON.parse(readFileSync(join(snapshot, 'scripts/secret-scan-fixtures.json'), 'utf8')).entries,
        readFile: file => readFileSync(join(snapshot, file), 'utf8'),
      }))
      const result = spawnSync('gitleaks', ['dir', snapshot, '--redact', '--no-banner', '--config', config], { cwd, stdio: 'inherit' })
      if (result.error) console.error('Instala Gitleaks y añádelo a PATH para ejecutar --secrets.')
      failed ||= result.status !== 0
    }
    console.log(`Privacidad: ${files.length} archivos revisados; ${findings.length} hallazgos de política.`)
    return failed ? 1 : 0
  } finally {
    for (const [directory, prefix] of [[snapshot, 'runly-privacy-'], [secretRules, 'runly-secret-rules-']]) {
      if (!directory) continue
      const absolute = realpathSync(directory)
      if (!absolute.startsWith(realpathSync(tmpdir()) + sep) || !basename(absolute).startsWith(prefix)) throw new Error('Unsafe scanner cleanup target')
      rmSync(absolute, { recursive: true })
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = checkRepository({ staged: process.argv.includes('--staged'), secrets: process.argv.includes('--secrets') })
}
