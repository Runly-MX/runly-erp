// Read-only audit of %TEMP%\runly-* folders, with an opt-in safe cleanup. Default: DRY RUN, nothing is deleted.
//   node apps/local-runtime/scripts/lab-temp-audit.mjs                     report only (JSON summary to stdout)
//   node apps/local-runtime/scripts/lab-temp-audit.mjs --execute --expect=N  delete MARKED folders whose owner is gone
//   node apps/local-runtime/scripts/lab-temp-audit.mjs --execute --include-legacy --expect=N   also LEGACY folders
// --execute needs --expect=N, the plan.count of a dry run with the same flags: the person sees the summary first, and a
// plan that changed in between (new folders, a lab that started) aborts with nothing deleted.
// A folder is never deleted because its name starts with runly- or because it is old. Ownership must be shown:
//   MARKED  = carries .runly-lab-owner; deletable when its pid is not running and it expired.
//   LEGACY  = name matches a temp pattern a Runly lab/test in THIS repo creates (derived from the source code), the pid in
//             the name (if any) is not running, older than 24 h, not a link/junction, not referenced by any doc.
//   PROTECTED = referenced by docs/ (evidence) or a *-shots folder; UNKNOWN = everything else. Neither is ever touched.
// A folder that contains a link or junction anywhere inside is UNKNOWN (a recursive delete must never reach outside).
// Locked files: the folder is first renamed in place; Windows refuses that when something holds a file open -> skipped.
import { execFileSync } from 'node:child_process'
import { lstatSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readOwner } from './lab-owner.mjs'

const EXECUTE = process.argv.includes('--execute'), LEGACY = process.argv.includes('--include-legacy')
const EXPECT = Number(process.argv.find((a) => a.startsWith('--expect='))?.slice(9))
const REPO = resolve(import.meta.dirname, '../../..')
const TEMP = realpathSync(tmpdir())
const DAY = 86400000

/** Temp folder patterns the repo's own labs and tests create: literals after tmpdir()/temp_dir(), placeholders -> wildcard. */
export function sourcePatterns(files) {
  const out = new Set()
  for (const text of files) for (const line of text.split('\n')) {
    if (!/tmpdir\(\)|temp_dir\(\)|TEMP/.test(line)) continue
    for (const m of line.matchAll(/[`'"](runly-[^`'"\s/\\]*)[`'"]/g)) {
      const lit = m[1]
      const re = lit.replace(/\$\{[^}]*\}|\{[^}]*\}/g, '\u0000').replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\u0000/g, '[^\\\\/]+')
      // A pattern must pin at least "runly-xyz": `runly-${RUN}` alone would claim every folder.
      if (/^runly-[a-z0-9]{3}/i.test(lit.replace(/\$\{[^}]*\}|\{[^}]*\}/g, '\u0000'))) out.add(`^${re}${lit.endsWith('-') ? '[^\\\\/]+' : ''}$`)
    }
  }
  return [...out].map((r) => new RegExp(r))
}

function repoSources() {
  const list = execFileSync('git', ['ls-files', '*.mjs', '*.js', '*.rs', '*.ps1'], { cwd: REPO, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\n').filter(Boolean)
  return list.filter((f) => !f.includes('node_modules')).map((f) => { try { return readFileSync(join(REPO, f), 'utf8') } catch { return '' } })
}
function docRefs() {
  const refs = new Set()
  for (const f of execFileSync('git', ['ls-files', 'docs/*.md'], { cwd: REPO, encoding: 'utf8' }).split('\n').filter(Boolean)) for (const m of readFileSync(join(REPO, f), 'utf8').matchAll(/runly-[A-Za-z0-9_-]+/g)) refs.add(m[0])
  return refs
}
function runningPids() {
  const out = execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8', maxBuffer: 16 << 20 })
  return new Set(out.split('\n').map((l) => Number(l.split('","')[1])).filter(Boolean))
}
function sizeOf(dir, budget = { n: 0 }) {
  let total = 0
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (++budget.n > 2_000_000) break
    const p = join(dir, e.name)
    try { const s = lstatSync(p); if (s.isSymbolicLink()) { budget.links = (budget.links ?? 0) + 1; continue } total += s.isDirectory() ? sizeOf(p, budget) : s.size } catch { /* vanished or denied */ }
  }
  return total
}
const prefixOf = (name) => name.replace(/-[0-9a-f]{8,}$/i, '').replace(/(-\d+)+$/, '').replace(/-[0-9a-f]{8}$/i, '')

export function classify(e, { patterns, refs, pids, now }) {
  if (e.link || e.innerLinks) return 'UNKNOWN'
  if (refs.has(e.name) || /-shots$/.test(e.name)) return 'PROTECTED'
  if (e.marker) return pids.has(e.marker.pid) || Date.parse(e.marker.expires ?? 0) > now ? 'ACTIVE' : 'MARKED'
  if (!patterns.some((r) => r.test(e.name))) return 'UNKNOWN'
  const pid = Number(/-(\d{2,7})(?:-[0-9a-f]{8})?$/i.exec(e.name)?.[1])
  if (pid && pids.has(pid) && now - e.mtime < DAY) return 'ACTIVE'
  return now - e.mtime > DAY ? 'LEGACY' : 'RECENT'
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const now = Date.now(), patterns = sourcePatterns(repoSources()), refs = docRefs(), pids = runningPids()
  const entries = []
  for (const d of readdirSync(TEMP, { withFileTypes: true })) {
    if (!d.name.startsWith('runly-')) continue
    const p = join(TEMP, d.name)
    let st; try { st = lstatSync(p) } catch { continue }
    const link = st.isSymbolicLink() || (st.isDirectory() && realpathSync(p) !== p)
    if (!st.isDirectory() && !link) continue
    const e = { name: d.name, path: p, link, mtime: statSync(p).mtimeMs, marker: link ? null : readOwner(p) }
    const budget = { n: 0 }
    e.size = link ? 0 : sizeOf(p, budget)
    e.innerLinks = budget.links ?? 0
    e.class = classify(e, { patterns, refs, pids, now })
    entries.push(e)
  }
  const sum = (l) => ({ count: l.length, bytes: l.reduce((a, e) => a + e.size, 0) })
  const by = (k) => Object.fromEntries(Object.entries(Object.groupBy(entries, k)).map(([g, l]) => [g, sum(l)]).sort((a, b) => b[1].bytes - a[1].bytes))
  const age = (e) => { const d = (now - e.mtime) / DAY; return d < 1 ? '<1d' : d < 7 ? '1-7d' : d < 30 ? '7-30d' : '>30d' }
  const deletable = entries.filter((e) => e.class === 'MARKED' || (LEGACY && e.class === 'LEGACY'))
  const report = { temp: TEMP, mode: EXECUTE ? 'EXECUTE' : 'DRY_RUN', includeLegacy: LEGACY, patternsFromSource: patterns.length, total: sum(entries), byClass: by((e) => e.class), byAge: by(age),
    topPrefixes: Object.fromEntries(Object.entries(by((e) => prefixOf(e.name))).slice(0, 25)), safelyRecoverable: { markedOnly: sum(entries.filter((e) => e.class === 'MARKED')), withLegacy: sum(entries.filter((e) => ['MARKED', 'LEGACY'].includes(e.class))) },
    protected: entries.filter((e) => e.class === 'PROTECTED').map((e) => e.name), active: entries.filter((e) => e.class === 'ACTIVE').map((e) => e.name) }
  report.plan = { ...sum(deletable), flags: LEGACY ? '--include-legacy' : '' }
  if (EXECUTE && EXPECT !== deletable.length) {
    report.aborted = `EXPECT_MISMATCH: plan has ${deletable.length} folders, --expect=${Number.isFinite(EXPECT) ? EXPECT : '(missing)'}; run the dry run first and pass its plan.count`
    console.log(JSON.stringify(report, null, 2)); process.exit(4)
  }
  if (EXECUTE) {
    const done = [], skipped = []
    for (const e of deletable) {
      // Canonical path check: the folder must still resolve to itself directly under TEMP.
      if (realpathSync(e.path) !== e.path || !e.path.startsWith(TEMP + sep)) { skipped.push([e.name, 'NOT_CANONICAL']); continue }
      if (e.marker && pids.has(e.marker.pid)) { skipped.push([e.name, 'OWNER_RUNNING']); continue }
      const tomb = `${e.path}.runly-deleting`
      try { renameSync(e.path, tomb) } catch { skipped.push([e.name, 'LOCKED']); continue }
      try { rmSync(tomb, { recursive: true, force: false }); done.push(e.name) } catch (err) { skipped.push([e.name, `RM_FAILED:${err.code}`]) }
    }
    report.deleted = done.length; report.skipped = skipped
  }
  console.log(JSON.stringify(report, null, 2))
}
