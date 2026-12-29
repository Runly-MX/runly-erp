#!/usr/bin/env node
// F02-F: builds the Runly POS Windows candidates. Two variants that can never be confused:
//
//   product  identifier mx.runly.pos, "Runly POS", no lab feature, UI without the development section and lab
//            banners. The executable is scanned: any laboratory override name in it fails the build.
//   lab      identifier mx.runly.pos.lab, "Runly POS LAB", --features lab (marked data dir + one lab CA root),
//            full development UI. For isolated laboratories only; never distributed.
//
// Usage: node scripts/build-pos.mjs <product|lab> [--version 0.9.0-rc.1] [--no-bundle]
// Authenticode (F08): with RUNLY_WIN_SIGN_THUMBPRINT set, Tauri signs the executable, the uninstaller and the installer through
// scripts/win-sign.ps1 (certificate from Cert:\CurrentUser\My, see that file); artifacts.json records each signature.
// Output: apps/local-runtime/dist/<variant>-<version>/ (installer + artifacts.json with SHA-256). Nothing is signed or
// published here; artifacts.json says so.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TAURI_DIR = join(ROOT, 'src-tauri')
const TAURI_CLI = resolve(ROOT, '../desktop/node_modules/.bin', process.platform === 'win32' ? 'tauri.CMD' : 'tauri')
const LAB_STRINGS = ['RUNLY_LR_UPDATE_SILENT', 'RUNLY_LR_LAB_STUCK_EXIT', 'RUNLY_LR_DATA_DIR', 'RUNLY_LR_LAB_CA_PEM', 'RUNLY_LR_FAULT', 'RUNLY_LR_CLOCK_OFFSET_MS', 'RUNLY_LR_PRINT_FAULT', 'RUNLY_LR_PRINT_OUTPUT_DIR', 'RUNLY_LR_EXPORT_DIR', '.runly-lab-owner']

const args = process.argv.slice(2)
const variant = args[0]
if (!['product', 'lab'].includes(variant)) { console.error('usage: build-pos.mjs <product|lab> [--version x.y.z] [--no-bundle]'); process.exit(2) }
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const base = JSON.parse(readFileSync(join(TAURI_DIR, 'tauri.pos.conf.json'), 'utf8'))
const version = flag('--version') ?? base.version
const bundle = !args.includes('--no-bundle')
const lab = variant === 'lab'

/** Product UI: everything between <!-- lab:start --> and <!-- lab:end --> is removed. */
function stripLab(html) {
  const out = html.replace(/<!-- lab:start -->[\s\S]*?<!-- lab:end -->/g, '')
  if (/lab:(start|end)|id="devmain"|id="prep"/.test(out)) throw new Error('UI_STRIP_INCOMPLETE')
  return out
}

/** AirFlow (@runly/pos-ui) is generated into ui/pos-ui before the UI is copied: the shipped UI never depends on a stale copy. */
function buildPosUi() {
  const r = spawnSync(process.execPath, [resolve(ROOT, '../../packages/pos-ui/build.mjs'), join(ROOT, 'ui', 'pos-ui'), '--scan', join(ROOT, 'ui')], { stdio: 'inherit' })
  if (r.status !== 0) throw new Error('POS_UI_BUILD_FAILED')
}

function makeUi(dest) {
  buildPosUi()
  rmSync(dest, { recursive: true, force: true })
  cpSync(join(ROOT, 'ui'), dest, { recursive: true })
  if (!lab) {
    const html = readFileSync(join(dest, 'index.html'), 'utf8').replace('<title>Runly - terminal local (referencia de desarrollo)</title>', '<title>Runly POS</title>')
    writeFileSync(join(dest, 'index.html'), stripLab(html))
  }
}

// Signature status as Windows reports it (Valid only with a trusted chain; a lab self-signed certificate reads UnknownError).
function authenticode(file) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `$s = Get-AuthenticodeSignature -LiteralPath '${file.replace(/'/g, "''")}'; "$($s.Status)|$($s.SignerCertificate.Thumbprint)|$($s.TimeStamperCertificate.Subject)"`], { encoding: 'utf8' })
  const [status, thumbprint, timestamp] = (r.stdout ?? '').trim().split('|')
  return { status: status || 'Unknown', signerThumbprint: thumbprint || null, timestamped: Boolean(timestamp) }
}
const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
function scanProduct(exe) {
  const bytes = readFileSync(exe)
  const found = LAB_STRINGS.filter((s) => bytes.includes(Buffer.from(s)))
  if (found.length) throw new Error(`PRODUCT_CONTAINS_LAB_OVERRIDES: ${found.join(', ')}`)
}

const uiDir = lab ? 'ui-dist-lab' : 'ui-dist'
const targetDir = join(TAURI_DIR, lab ? 'target-pos-lab' : 'target-pos-product')
makeUi(join(ROOT, uiDir))
const config = {
  ...base, version, build: { frontendDist: `../${uiDir}` },
  ...(lab ? { productName: 'Runly POS LAB', identifier: 'mx.runly.pos.lab', app: { windows: [{ ...base.app.windows[0], title: 'Runly POS LAB - no usar en un establecimiento', maximized: false, center: false, focus: false, alwaysOnBottom: true }] } } : {}),
}
if (process.env.RUNLY_WIN_SIGN_THUMBPRINT) config.bundle = { ...config.bundle, windows: { ...config.bundle.windows, signCommand: { cmd: 'powershell', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(ROOT, 'scripts', 'win-sign.ps1'), '%1'] } } }
const configFile = join(targetDir, `tauri.pos.${variant}.gen.json`)
mkdirSync(targetDir, { recursive: true })
writeFileSync(configFile, JSON.stringify(config, null, 2))

const cli = ['build', '--config', configFile, ...(lab ? ['--features', 'lab'] : []), ...(bundle ? [] : ['--no-bundle'])]
console.log(`[build-pos] ${variant} ${version}: tauri ${cli.join(' ')}`)
const r = spawnSync(TAURI_CLI, cli, { cwd: TAURI_DIR, stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, RUNLY_LR_APP_ID: 'runly.pos', CARGO_TARGET_DIR: targetDir } })
if (r.status !== 0) { console.error(`[build-pos] tauri build failed (${r.status})`); process.exit(1) }

const exe = join(targetDir, 'release', 'runly_local_runtime.exe')
if (!existsSync(exe)) throw new Error(`missing ${exe}`)
if (!lab) scanProduct(exe)
// Build record next to the binary: lab-preflight.mjs refuses a release-lab binary whose version is not the tree's (throwaway builds).
writeFileSync(join(targetDir, 'release', 'runly-build.json'), JSON.stringify({ version, variant, sha256: sha256(exe), builtAt: new Date().toISOString() }, null, 2))
const out = join(ROOT, 'dist', `${variant}-${version}`)
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const files = [{ kind: 'executable', file: exe }]
const nsis = join(targetDir, 'release', 'bundle', 'nsis')
// Exact name: a substring match took a throwaway 0.11.0-rc.6.1 installer left in the same bundle folder into the 0.11.0-rc.6 candidate.
const installerName = `${config.productName}_${version}_x64-setup.exe`
if (bundle && !existsSync(join(nsis, installerName))) throw new Error(`missing installer ${installerName}`)
if (bundle) files.push({ kind: 'installer', file: join(nsis, installerName) })
const artifacts = files.map(({ kind, file }) => {
  const name = file.split(/[\\/]/).pop()
  cpSync(file, join(out, name))
  return { kind, name, bytes: readFileSync(file).length, sha256: sha256(file), authenticode: authenticode(join(out, name)) }
})
const installers = artifacts.filter((a) => a.kind === 'installer')
const manifest = {
  product: config.productName, identifier: config.identifier, version, variant, build: lab ? 'release-lab' : 'release',
  // The installer is what ships: Tauri signs the copy of the executable it packs (and the uninstaller), not target/release.
  signed: installers.length > 0 && installers.every((a) => a.authenticode.status === 'Valid'),
  signature: installers.length && installers.every((a) => a.authenticode.status === 'Valid') ? 'Authenticode, trusted chain (installer and the executable inside it)' : installers.some((a) => a.authenticode.signerThumbprint) ? 'Authenticode with an untrusted certificate (lab or self-signed): not distributable' : 'none: unsigned local candidate (Authenticode and update signing pending, see docs/RUNLY_POS_WINDOWS_RELEASE_CHECKLIST.md)',
  distributable: false, labOverridesScan: lab ? 'not applicable (lab build)' : 'passed', builtAt: new Date().toISOString(),
  commit: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim(),
  dirty: spawnSync('git', ['status', '--porcelain', '--', '.'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim() !== '',
  artifacts,
}
writeFileSync(join(out, 'artifacts.json'), JSON.stringify(manifest, null, 2))
console.log(JSON.stringify(manifest, null, 2))
