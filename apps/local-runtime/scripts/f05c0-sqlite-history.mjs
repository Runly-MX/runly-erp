// F05-C0 CP2-A history lab. The store is written by the runtime BEFORE schema v18 (code of commit 571ed9d56, extracted into a scratch
// tree and built there), then upgraded by today's runtime, then offered back to the old runtime, which must refuse it.
//   node apps/local-runtime/scripts/f05c0-sqlite-history.mjs
// Everything lives under one scratch directory (printed); nothing shared is touched, no TEMP sweep, nothing is printed to a printer.
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const TAURI = join(ROOT, 'apps/local-runtime/src-tauri')
const PREVIOUS = '571ed9d56' // last commit whose runtime has schema v17
const scratch = mkdtempSync(join(tmpdir(), 'runly-f05c0-hist-'))
const oldTree = join(scratch, 'old')
mkdirSync(oldTree, { recursive: true })
const env = { ...process.env, RUNLY_LR_APP_ID: 'runly.pos', CARGO_TARGET_DIR: join(TAURI, 'target-pos') }
const run = (cmd, args, opts = {}) => {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const r = spawnSync(cmd, args, { stdio: 'pipe', encoding: 'utf8', env: { ...env, ...opts.env }, cwd: opts.cwd, shell: false })
    const out = (r.stdout ?? '') + (r.stderr ?? '')
    if (r.status === 0) return out
    if (out.includes('exit code: 1104') && attempt < 3) continue // intermittent linker file lock on Windows
    process.stdout.write(out.split('\n').slice(-40).join('\n'))
    throw new Error(`${cmd} ${args.join(' ')} failed`)
  }
}

// 1. The previous runtime's source, exactly as committed.
const tar = join(scratch, 'old.tar')
execFileSync('git', ['-C', ROOT, 'archive', '-o', tar, PREVIOUS, 'apps/local-runtime/src-tauri', 'apps/local-runtime/ui', 'packages/local-identity'])
execFileSync('tar', ['-xf', '../old.tar'], { cwd: oldTree })
const oldCrate = join(oldTree, 'apps/local-runtime/src-tauri')
mkdirSync(join(oldCrate, 'tests/fixtures'), { recursive: true })
for (const f of ['f05c0_dump.rs', 'f05c0_seed_history.rs']) copyFileSync(join(TAURI, 'tests/fixtures', f), join(oldCrate, 'tests/fixtures', f))
copyFileSync(join(TAURI, "tests/fixtures/f05c0_seed_history.rs"), join(oldCrate, "tests/seed_history.rs"))
const oldSeed = join(oldCrate, 'tests/seed_history.rs')
// The seeder includes its dump helper relative to itself.
execFileSync('node', ['-e', `const fs=require('fs');const p=${JSON.stringify(oldSeed)};fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace('include!("f05c0_dump.rs")','include!("fixtures/f05c0_dump.rs")'))`])

const histDir = join(scratch, 'hist')
const migrated = join(scratch, 'migrated')
const shared = { F05C0_HIST_DIR: histDir, F05C0_MIGRATED_DIR: migrated }
// The previous runtime's build output is cached between runs (a cold build of the whole dependency tree takes a quarter of an hour).
const cache = join(tmpdir(), 'runly-f05c0-hist-cache', 'target-old-v2')
mkdirSync(cache, { recursive: true })
const oldEnv = { ...shared, CARGO_TARGET_DIR: cache }

console.log('1/3 previous runtime writes a populated v17 store')
run('cargo', ['test', '-j', '1', '--test', 'seed_history', 'seed_a_populated_previous_runtime_store', '--', '--exact'], { cwd: oldCrate, env: oldEnv })
console.log('2/3 today runtime upgrades it (atomicity, preservation, meaning, new capability)')
const out = run('cargo', ['test', '-j', '1', '--test', 'f05c0_history', '--', '--ignored', '--nocapture'], { cwd: TAURI, env: shared })
if (!out.includes('HISTORY VERIFIED')) throw new Error('history verification did not complete')
console.log('3/3 the previous runtime refuses the v18 store')
run('cargo', ['test', '-j', '1', '--test', 'seed_history', 'the_previous_runtime_refuses_the_newer_schema', '--', '--exact'], { cwd: oldCrate, env: oldEnv })
console.log('HISTORY LAB OK  scratch:', scratch)
if (!process.argv.includes('--keep')) rmSync(scratch, { recursive: true, force: true })
