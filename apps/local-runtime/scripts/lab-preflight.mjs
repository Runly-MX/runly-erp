// F04-E CP0: shared lab preflight. Before a lab drives a Windows binary, check that the binary was built from the code and
// local schema in this tree (no launch: the identity is read from the executable), for the expected app and build kind,
// and that the lab's own resources are available. An incompatible binary aborts with the exact rebuild command; nothing
// is rebuilt automatically and no database is touched. A documentation-only change never invalidates a build: the
// identity covers Rust sources, migrations, the packaged UI, manifests, capabilities and permissions (see build.rs).
//
// Usage in a lab:   import { preflightOrExit } from './lab-preflight.mjs'; preflightOrExit(EXE, { kind: 'debug' })
// CLI:              node apps/local-runtime/scripts/lab-preflight.mjs [debug|release-lab] [exe]
import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Every lab imports this module: lab binaries then show their window without taking the focus (src-tauri/src/lib.rs show_main).
process.env.RUNLY_LR_LAB_NOFOCUS ??= '1'

const TAURI_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../src-tauri')
// Same list, same order rules as build.rs INPUTS.
const INPUTS = ['src', '../ui', 'Cargo.toml', 'Cargo.lock', 'build.rs', 'capabilities', 'permissions/local-identity.toml', 'tauri.conf.json', 'tauri.pos.conf.json']

export const EXES = {
  debug: join(TAURI_DIR, 'target-pos/debug/runly_local_runtime.exe'),
  'release-lab': join(TAURI_DIR, 'target-pos-lab/release/runly_local_runtime.exe'),
}
export const REBUILD = {
  debug: 'cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build',
  'release-lab': 'node apps/local-runtime/scripts/build-pos.mjs lab --no-bundle',
  release: 'cd apps/local-runtime/src-tauri && RUNLY_LR_APP_ID=runly.pos CARGO_TARGET_DIR=target-pos cargo build --release',
}

/** FNV-1a 64 as two 32-bit halves (h * 0x100000001b3 = (h << 40) + h * 0x1b3, mod 2^64). Returns 16 hex digits. */
export function fnv1a64(chunks) {
  let hi = 0xcbf29ce4, lo = 0x84222325
  for (const buf of chunks) for (let i = 0; i < buf.length; i++) {
    lo = (lo ^ buf[i]) >>> 0
    const t = lo * 0x1b3
    const carry = Math.floor(t / 4294967296)
    const nlo = t % 4294967296
    hi = (hi * 0x1b3 + carry + ((lo << 8) >>> 0)) % 4294967296
    lo = nlo
  }
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0')
}

function walk(p, out) {
  let st
  try { st = statSync(p) } catch { return }
  if (st.isDirectory()) for (const n of readdirSync(p)) walk(join(p, n), out)
  else if (st.isFile()) out.push(p)
}

/** What a binary built from this tree right now would carry. */
export function treeIdentity() {
  const files = []
  for (const i of INPUTS) walk(join(TAURI_DIR, i), files)
  const rel = files.map((f) => ({ name: relative(TAURI_DIR, f).replace(/\\/g, '/'), f })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const zero = Buffer.from([0])
  const chunks = []
  for (const { name, f } of rel) chunks.push(Buffer.from(name), zero, readFileSync(f), zero)
  const schema = Math.max(0, ...readdirSync(join(TAURI_DIR, 'src/store/sql')).map((n) => parseInt(n.split('_')[0], 10)).filter(Number.isFinite))
  return { id: fnv1a64(chunks), schema, files: rel.length }
}

/** Identity embedded by build.rs, or null for a binary built before F04-E (which is then always stale). */
export function binaryIdentity(exe) {
  const bytes = readFileSync(exe)
  const at = bytes.indexOf('RUNLY-LR-BUILD{')
  if (at < 0) return null
  const end = bytes.indexOf('}', at)
  const fields = Object.fromEntries(bytes.subarray(at + 15, end).toString('latin1').split(';').map((kv) => kv.split('=')))
  return { ...fields, schema: Number(fields.schema), files: Number(fields.files) }
}

/** Returns { ok, problems[], binary, tree, rebuild }. `needs`: native commands the lab will call. */
export function preflight(exe, { kind = 'debug', app = 'runly.pos', needs = [] } = {}) {
  const problems = []
  const tree = treeIdentity()
  let binary = null
  if (!existsSync(exe)) problems.push(`BINARY_MISSING: ${exe}`)
  else {
    binary = binaryIdentity(exe)
    if (!binary) problems.push('BINARY_WITHOUT_IDENTITY: built before the F04-E preflight, treat as stale')
    else {
      if (binary.kind !== kind) problems.push(`BUILD_KIND: binary is ${binary.kind}, lab needs ${kind}`)
      if (binary.app !== app) problems.push(`APP_ID: binary is ${binary.app}, lab needs ${app}`)
      if (binary.schema !== tree.schema) problems.push(`SCHEMA: binary migrates to v${binary.schema}, tree is at v${tree.schema}`)
      if (binary.id !== tree.id) problems.push(`SOURCES_CHANGED: binary ${binary.id}, tree ${tree.id} (Rust, migrations, UI, manifests or permissions changed since the build)`)
    }
  }
  const allowed = readFileSync(join(TAURI_DIR, 'permissions/local-identity.toml'), 'utf8')
  for (const c of needs) if (!allowed.includes(`"${c}"`)) problems.push(`COMMAND_NOT_ALLOWED: ${c}`)
  try { accessSync(tmpdir(), constants.W_OK) } catch { problems.push(`TEMP_NOT_WRITABLE: ${tmpdir()}`) }
  return { ok: problems.length === 0, problems, binary, tree, rebuild: REBUILD[kind] }
}

export function preflightOrExit(exe, opts = {}) {
  const r = preflight(exe, opts)
  if (r.ok) { console.log(`[preflight] ${opts.kind ?? 'debug'} binary matches the tree (${r.binary.id}, schema v${r.binary.schema})`); return r }
  console.error(`[preflight] incompatible binary ${exe}\n  ${r.problems.join('\n  ')}\nRebuild it (nothing was run, no data touched):\n  ${r.rebuild}`)
  process.exit(3)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const kind = process.argv[2] ?? 'debug'
  const r = preflight(process.argv[3] ?? EXES[kind], { kind })
  console.log(JSON.stringify(r, null, 2))
  process.exit(r.ok ? 0 : 3)
}
