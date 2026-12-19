#!/usr/bin/env node
// F03-E: builds the self-contained Runly Edge distribution (Windows x64) and, if NSIS is present, its installer.
//   node apps/edge-dist/build-edge-dist.mjs --version 0.1.0-rc.1 [--pg <pgsql dir>] [--out <dir>] [--rev HEAD]
//        [--extra-migrations <dir>] [--fast]   (labs only: extra migration folders appended to the packed chain;
//        --fast compresses the installer with zlib instead of solid LZMA)
// Output: <out>/<version>/RunlyEdge/   app/ (bundles, ui, sql, migrations, node_modules), pgsql/, runtime/node.exe,
//         manifest.json (SHA-256 of every file), THIRD_PARTY.md;  <out>/RunlyEdge-Lab-Setup-<version>.exe
// The build never publishes anything; artifacts stay local.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync, createReadStream } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { packMigrations } from './lib/edge-migrations.mjs'

const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '../..')
const argv = process.argv.slice(2), arg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d }
const version = arg('version', '0.1.0-rc.1'), rev = arg('rev', 'HEAD')
const pgSrc = resolve(arg('pg', join(repo, '.artifacts/f03e-vendor/pgsql-18.6/pgsql')))
const outRoot = resolve(arg('out', join(repo, '.artifacts/f03e-dist'))), root = join(outRoot, version, 'RunlyEdge'), app = join(root, 'app')
const t0 = Date.now(), log = (m) => console.error(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`)
if (!existsSync(join(pgSrc, 'bin', 'postgres.exe'))) throw new Error(`PostgreSQL binaries not found in ${pgSrc}`)
rmSync(join(outRoot, version), { recursive: true, force: true }); mkdirSync(app, { recursive: true })

// 1. Bundles: the supervisor and the Edge CLI. Prisma/pg stay external (shipped in node_modules); sharp and
//    playwright are optional paths the Edge never reaches (image previews, browser automation).
const esbuild = createRequire(join(repo, 'apps/api/package.json'))('esbuild')
const external = ['@prisma/client', '@prisma/adapter-pg', 'pg', 'pg-native', 'sharp', 'playwright', 'playwright-core', 'chromium-bidi', 'electron']
const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" }
for (const [entry, file] of [[join(repo, 'apps/api/scripts/edge.mjs'), 'edge.mjs'], [join(here, 'bin/runly-edge.mjs'), 'runly-edge.mjs']]) {
  const r = await esbuild.build({ entryPoints: [entry], outfile: join(app, file), bundle: true, platform: 'node', format: 'esm', target: 'node22', external, banner, logLevel: 'warning', legalComments: 'none', metafile: true, define: { __RUNLY_EDGE_VERSION__: JSON.stringify(version) } })
  log(`bundle ${file}: ${statSync(join(app, file)).size} bytes, ${Object.keys(r.metafile.inputs).length} inputs`)
}
cpSync(join(here, 'ui'), join(app, 'ui'), { recursive: true }); cpSync(join(repo, 'apps/api/src/edge/edge-admin.html'), join(app, 'edge-admin.html')) // read via import.meta.url by edge-server.js
for (const p of ['src/tokens.css', 'fonts/sn-pro.woff2', 'fonts/sn-pro-OFL.txt']) cpSync(join(repo, 'packages/pos-ui', p), join(app, 'pos-ui', p)) // AirFlow for edge-admin.html (/edge/pos-ui/)
 cpSync(join(here, 'sql'), join(app, 'sql'), { recursive: true })

// 2. Real migration chain from git objects (+ lab-only extras for the upgrade test).
const packed = packMigrations({ repo, rev, out: join(app, 'migrations') })
const extra = arg('extra-migrations')
if (extra) {
  const m = JSON.parse(readFileSync(join(app, 'migrations/migrations.manifest.json'), 'utf8'))
  for (const d of readdirSync(extra)) {
    cpSync(join(extra, d), join(app, 'migrations/migrations', d), { recursive: true })
    m.files.push({ file: `prisma/migrations/${d}/migration.sql`, sha256: createHash('sha256').update(readFileSync(join(extra, d, 'migration.sql'))).digest('hex'), lab: true })
  }
  writeFileSync(join(app, 'migrations/migrations.manifest.json'), JSON.stringify(m, null, 1))
}
log(`migrations: ${packed.migrations}${extra ? ' + lab extras' : ''}`)

// 3. node_modules closure for the externals + the prisma CLI (migrate deploy), resolved through pnpm's real paths.
const nm = join(app, 'node_modules'), placed = new Map(), licenses = []
function place(name, fromDir, into) {
  let dir
  try { dir = dirname(realpathSync(createRequire(join(fromDir, 'noop.js')).resolve(`${name}/package.json`))) } catch {
    try { let d = realpathSync(fromDir); while (d !== dirname(d)) { const c = join(d, 'node_modules', name); if (existsSync(join(c, 'package.json'))) { dir = realpathSync(c); break } d = dirname(d) } } catch { /* optional */ }
  }
  if (!dir) return null
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const at = placed.get(name)
  if (at && at.version === pkg.version) return at.target
  const target = at ? join(into, 'node_modules', name) : join(nm, name) // version conflict: nest under the dependent
  if (!at) placed.set(name, { version: pkg.version, target })
  cpSync(dir, target, { recursive: true, dereference: true, filter: (s) => !/[\\/]node_modules$/.test(s) || s === dir })
  licenses.push({ name, version: pkg.version, license: typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? 'ver paquete' })
  for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) place(dep, dir, target)
  return target
}
const apiDir = join(repo, 'apps/api'), prismaDir = dirname(realpathSync(createRequire(join(apiDir, 'noop.js')).resolve('prisma/package.json')))
for (const n of ['@prisma/client', '@prisma/adapter-pg', 'pg']) place(n, apiDir, nm)
place('prisma', apiDir, nm)
// The generated client lives next to @prisma/client's real path in pnpm's store.
const clientReal = dirname(realpathSync(createRequire(join(apiDir, 'noop.js')).resolve('@prisma/client/package.json')))
cpSync(join(clientReal, '..', '..', '.prisma'), join(nm, '.prisma'), { recursive: true, dereference: true })
void prismaDir
log(`node_modules: ${placed.size} packages`)

// 4. Runtime and database engine.
mkdirSync(join(root, 'runtime'), { recursive: true }); cpSync(process.execPath, join(root, 'runtime', 'node.exe'))
cpSync(pgSrc, join(root, 'pgsql'), { recursive: true })
const nodeLicense = join(dirname(process.execPath), 'LICENSE')
mkdirSync(join(root, 'licenses'), { recursive: true })
if (existsSync(nodeLicense)) cpSync(nodeLicense, join(root, 'licenses', 'node-LICENSE.txt'))
writeFileSync(join(root, 'licenses', 'postgresql-LICENSE.txt'), 'PostgreSQL Database Management System (PostgreSQL License)\n\nPortions Copyright (c) 1996-2025, The PostgreSQL Global Development Group\nPortions Copyright (c) 1994, The Regents of the University of California\n\nPermission to use, copy, modify, and distribute this software and its documentation for any purpose, without fee, and without a written agreement is hereby granted, provided that the above copyright notice and this paragraph and the following two paragraphs appear in all copies.\n\nIN NO EVENT SHALL THE UNIVERSITY OF CALIFORNIA BE LIABLE TO ANY PARTY FOR DIRECT, INDIRECT, SPECIAL, INCIDENTAL, OR CONSEQUENTIAL DAMAGES, INCLUDING LOST PROFITS, ARISING OUT OF THE USE OF THIS SOFTWARE AND ITS DOCUMENTATION, EVEN IF THE UNIVERSITY OF CALIFORNIA HAS BEEN ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.\n\nTHE UNIVERSITY OF CALIFORNIA SPECIFICALLY DISCLAIMS ANY WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE. THE SOFTWARE PROVIDED HEREUNDER IS ON AN "AS IS" BASIS, AND THE UNIVERSITY OF CALIFORNIA HAS NO OBLIGATIONS TO PROVIDE MAINTENANCE, SUPPORT, UPDATES, ENHANCEMENTS, OR MODIFICATIONS.\n')
const pgVer = execFileSync(join(root, 'pgsql/bin/postgres.exe'), ['--version'], { encoding: 'utf8' }).trim()
writeFileSync(join(root, 'THIRD_PARTY.md'), ['# Componentes de terceros', '', `- Node.js ${process.version} (MIT y otras; licenses/node-LICENSE.txt)`, `- ${pgVer}, binarios EDB para Windows x64 (PostgreSQL License; licenses/postgresql-LICENSE.txt). Los binarios incluyen bibliotecas (OpenSSL, ICU, zlib, libxml2 y otras) con sus propias licencias permisivas.`, '', '## Paquetes de Node incluidos', '', ...licenses.sort((a, z) => a.name.localeCompare(z.name)).map((l) => `- ${l.name} ${l.version}: ${l.license}`), ''].join('\n'))

// 5. Launchers + manifest (SHA-256 of every file; the installer and the support report reference it).
writeFileSync(join(root, 'runly-edge.cmd'), '@echo off\r\n"%~dp0runtime\\node.exe" "%~dp0app\\runly-edge.mjs" %*\r\n')
const files = []
const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p) } }
walk(root)
const sha = (f) => new Promise((ok) => { const h = createHash('sha256'); createReadStream(f).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))) })
const entries = []
for (const f of files) entries.push({ path: relative(root, f).replaceAll('\\', '/'), bytes: statSync(f).size, sha256: await sha(f) })
const commit = execFileSync('git', ['rev-parse', rev], { cwd: repo, encoding: 'utf8' }).trim()
const manifest = { product: 'Runly Edge', version, commit, builtAt: new Date().toISOString(), node: process.version, postgres: pgVer, migrations: packed.migrations + (extra ? readdirSync(extra).length : 0), files: entries.length, bytes: entries.reduce((s, e) => s + e.bytes, 0), entries }
writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest, null, 1))
log(`distribution: ${entries.length} files, ${(manifest.bytes / 1024 ** 2).toFixed(1)} MB`)

// 6. Installer (NSIS, per-user lab identity). Never signed, never published.
const makensis = [join(process.env.LOCALAPPDATA ?? '', 'tauri/NSIS/makensis.exe'), 'makensis'].find((p) => p === 'makensis' || existsSync(p))
let installer = null
const nsi = join(here, 'installer', 'runly-edge.nsi')
const r = spawnSync(makensis, ['/V2', ...(argv.includes('--fast') ? ['/DFASTCOMP'] : []), `/DVERSION=${version}`, `/DSRC=${root}`, `/DOUT=${join(outRoot, `RunlyEdge-Lab-Setup-${version}.exe`)}`, nsi], { encoding: 'utf8' })
if (r.status === 0) { installer = join(outRoot, `RunlyEdge-Lab-Setup-${version}.exe`); log(`installer: ${installer} ${statSync(installer).size} bytes`) } else log(`installer NOT built: ${(r.stderr || r.stdout || r.error?.message || '').slice(-800)}`)
console.log(JSON.stringify({ ok: true, version, commit, root, installer, installerSha256: installer ? await sha(installer) : null, installerBytes: installer ? statSync(installer).size : null, files: entries.length, bytes: manifest.bytes, ms: Date.now() - t0 }))
