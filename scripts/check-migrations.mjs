#!/usr/bin/env node
// F03-A: run before applying migrations from any checkout. Fails when a prisma/migrations/**/migration.sql in the
// working copy differs from its committed (canonical, LF) content: a Windows checkout with core.autocrlf turns some
// files into CRLF, and SQL function bodies and string literals would then be stored with carriage returns, unlike a
// clean install. Also lists the migrations that cannot run inside a transaction and how many have no explicit
// BEGIN/COMMIT (Prisma does not wrap PostgreSQL migrations: a failure leaves the earlier statements applied).
//
//   node scripts/check-migrations.mjs            exit 1 if any working copy is not canonical
//   node scripts/check-migrations.mjs --report   also prints the transaction report
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const git = (...a) => execFileSync('git', a, { encoding: 'buffer', maxBuffer: 256 * 1024 * 1024 })
const files = git('ls-files', '-z', 'prisma/migrations').toString().split('\0').filter((f) => f.endsWith('/migration.sql'))

export function canonicalProblems() {
  const out = []
  for (const f of files) {
    const committed = git('show', `HEAD:${f}`)
    let local
    try { local = readFileSync(f) } catch { out.push({ file: f, problem: 'missing in the working copy' }); continue }
    if (committed.includes(13)) out.push({ file: f, problem: 'committed with CR (CRLF)' })
    if (!local.equals(committed)) out.push({ file: f, problem: local.includes(13) && local.toString().replace(/\r\n/g, '\n') === committed.toString() ? 'CRLF in the working copy' : 'differs from the committed content' })
  }
  return out
}

export function transactionReport() {
  const nonTx = [], unwrapped = []
  for (const f of files) {
    const sql = readFileSync(f, 'utf8')
    if (/\bCONCURRENTLY\b|ALTER\s+TYPE\s+\S+\s+ADD\s+VALUE|\bVACUUM\b/i.test(sql)) nonTx.push(f)
    if (!/^\s*BEGIN\s*;/im.test(sql) && (sql.match(/;\s*$/gm) ?? []).length > 1) unwrapped.push(f)
  }
  return { total: files.length, nonTransactional: nonTx, multiStatementWithoutBegin: unwrapped.length }
}

if (process.argv[1]?.endsWith('check-migrations.mjs')) {
  const problems = canonicalProblems()
  for (const p of problems) console.log(`NOT CANONICAL ${p.file}: ${p.problem}`)
  if (process.argv.includes('--report')) console.log(JSON.stringify(transactionReport(), null, 1))
  console.log(problems.length ? `RESULT: FAIL (${problems.length} of ${files.length} migrations differ from the committed content; do not migrate from this checkout)` : `RESULT: PASS (${files.length} migrations match the committed content)`)
  process.exit(problems.length ? 1 : 0)
}
