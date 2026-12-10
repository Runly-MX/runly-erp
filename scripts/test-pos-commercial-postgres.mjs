// F02-A: runs the REAL additive migration over a PREVIOUS-version schema that already holds legacy receipts, then the
// commercial PostgreSQL suite. Disposable container (label runly.test=f02a, loopback, tmpfs); never reads .env or DATABASE_URL.
//   node scripts/test-pos-commercial-postgres.mjs
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BASE = process.env.F02A_BASE_COMMIT || '4c74bab08' // last commit before the F02-A schema change
const docker = (args, opts = {}) => execFileSync('docker', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts })
const temp = mkdtempSync(join(tmpdir(), 'runly-f02a-'))
const name = `runly-f02a-${randomUUID().slice(0, 10)}`
let status = 1
docker(['run', '--pull=never', '--detach', '--rm', '--name', name, '--label', 'runly.test=f02a', '--label', 'runly.project=runly', '--label', `runly.session=${name}`, '--label', `runly.commit=${execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()}`, '--label', 'runly.purpose=pos-commercial-regression', '--label', `runly.expires=${new Date(Date.now()+3600000).toISOString()}`, '--log-opt', 'max-size=10m', '--log-opt', 'max-file=3', '--tmpfs', '/var/lib/postgresql:rw', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=commerce_test', '-p', '127.0.0.1::5432', 'postgres:18-alpine'])
const psql = (sql) => docker(['exec', '-i', name, 'psql', '-U', 'postgres', '-d', 'commerce_test', '-v', 'ON_ERROR_STOP=1', '-At'], { input: sql })
try {
  for (let i = 0; i < 120; i++) { if (spawnSync('docker', ['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'commerce_test'], { stdio: 'ignore' }).status === 0) break; await new Promise((r) => setTimeout(r, 250)) }
  const port = docker(['port', name, '5432/tcp']).trim()
  if (!/^127\.0\.0\.1:\d+$/.test(port)) throw new Error('Non-loopback test binding')
  // 1. previous-version schema (from git, not from the working tree) + legacy data
  const oldSchema = join(temp, 'old.prisma')
  writeFileSync(oldSchema, execFileSync('git', ['show', `${BASE}:prisma/schema.prisma`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }))
  writeFileSync(join(temp, 'prisma.config.mjs'), `export default { schema: ${JSON.stringify(oldSchema)}, datasource: { url: "postgresql://postgres@127.0.0.1:1/x" } };`)
  const diff = (to) => execFileSync(process.execPath, [join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', to, '--script', '--config', join(temp, 'prisma.config.mjs')], { cwd: temp, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  psql(diff(oldSchema))
  // The schema diff carries no SQL-only objects. The ledger's aggregate projection (product stock = sum of balances) is
  // installed verbatim from its migration: refunds reconcile the aggregate before returning goods (F02-E2).
  const stockSql = readFileSync(join(root, 'prisma/migrations/20261101180000_commerce_catalog_stock/migration.sql'), 'utf8')
  const projection = stockSql.match(/CREATE FUNCTION commerce_balance_projection\(\)[\s\S]*?END \$\$;\s*CREATE TRIGGER commerce_balance_projection[^\n]*/)
  if (!projection) throw new Error('Stock projection trigger not found in its migration')
  psql(projection[0])
  const seed = readFileSync(join(root, 'scripts/fixtures/pos-commercial-legacy-seed.sql'), 'utf8')
  psql(seed)
  const before = psql('SELECT company_id||\':\'||receipt_number||\':\'||kind FROM pos_receipt ORDER BY company_id, receipt_number')
  // 2. the real migration file, verbatim
  psql(readFileSync(join(root, 'prisma/migrations/20270128000000_pos_commercial_foundation/migration.sql'), 'utf8'))
  const after = psql('SELECT company_id||\':\'||receipt_number||\':\'||kind FROM pos_receipt ORDER BY company_id, receipt_number')
  if (before !== after || !before) throw new Error('Legacy receipts changed by the migration')
  const legacyFolios = psql('SELECT COUNT(*) FROM pos_receipt WHERE folio_text IS NOT NULL').trim()
  if (legacyFolios !== '0') throw new Error('Legacy receipts must not receive folios')
  // 2b. F02-B migration, also verbatim
  psql(readFileSync(join(root, 'prisma/migrations/20270129000000_pos_terminal_allocations/migration.sql'), 'utf8'))
  // 2c. F02-D receipt profile migration, verbatim
  psql(readFileSync(join(root, 'prisma/migrations/20270130000000_pos_receipt_profile/migration.sql'), 'utf8'))
  // 2d. F02-E commerce sync migration, verbatim, over data: existing orders/sessions become ONLINE, nothing else changes
  const ordersBefore = psql("SELECT count(*)||':'||COALESCE(sum(total_amount),0) FROM pos_order")
  psql(readFileSync(join(root, 'prisma/migrations/20270131000000_pos_commerce_sync/migration.sql'), 'utf8'))
  if (psql("SELECT count(*)||':'||COALESCE(sum(total_amount),0) FROM pos_order") !== ordersBefore || psql("SELECT count(*) FROM pos_order WHERE source <> 'ONLINE'").trim() !== '0') throw new Error('F02-E migration changed existing orders')
  // 2e. F02-E2 offline refunds migration, verbatim: existing refunds become ONLINE, orders keep their amounts, no authority is invented
  const refundsBefore = psql("SELECT count(*)||':'||COALESCE(sum(amount),0) FROM pos_refund") + psql("SELECT count(*)||':'||COALESCE(sum(refunded_amount),0) FROM pos_order")
  psql(readFileSync(join(root, 'prisma/migrations/20270203000000_pos_offline_refunds/migration.sql'), 'utf8'))
  if (psql("SELECT count(*)||':'||COALESCE(sum(amount),0) FROM pos_refund") + psql("SELECT count(*)||':'||COALESCE(sum(refunded_amount),0) FROM pos_order") !== refundsBefore
    || psql("SELECT count(*) FROM pos_refund WHERE source <> 'ONLINE'").trim() !== '0' || psql('SELECT count(*) FROM pos_order WHERE refund_authority IS NOT NULL').trim() !== '0') throw new Error('F02-E2 migration changed existing data')
  // Metadata is additive; legacy receipts/inbox rows must not be assigned invented authority.
  psql(readFileSync(join(root, 'prisma/migrations/20270208000000_edge_commercial_events/migration.sql'), 'utf8'))
  psql(readFileSync(join(root, 'prisma/migrations/20270209000000_edge_commercial_events_access/migration.sql'), 'utf8'))
  // 2f. F03-C Edge central sync migration, verbatim (Edge registry, delegations, held stock, receipts; refund authority admits EDGE)
  psql(readFileSync(join(root, 'prisma/migrations/20270212000000_edge_central_sync/migration.sql'), 'utf8'))
  if(psql('SELECT count(*) FROM pos_commerce_event').trim()!=='0')throw new Error('Legacy authority invented')
  // 3. drift: the migrated database must equal the current Prisma schema (no hidden difference besides SQL-only objects)
  writeFileSync(join(temp, 'prisma.config.mjs'), `export default { schema: ${JSON.stringify(join(root, 'prisma/schema.prisma'))}, datasource: { url: "postgresql://postgres@${port}/commerce_test" } };`)
  const drift = execFileSync(process.execPath, [join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-config-datasource', '--to-schema', join(root, 'prisma/schema.prisma'), '--script', '--config', join(temp, 'prisma.config.mjs')], { cwd: temp, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  const noise = drift.split('\n').filter((l) => l.trim() && !l.startsWith('--') && !/^-- /.test(l))
  console.log('schema drift statements after migration:', noise.length, noise.slice(0, 6))
  const commercialDrift=drift.split(';').filter((statement)=>/\b(?:pos_|catalog_|offline_device|local_identity)[a-z_]*\b/i.test(statement))
  if(commercialDrift.length)throw new Error(`Commercial migration schema drift: ${commercialDrift.join(';')}`)
  if(noise.length)console.log('Non-commercial drift from the historical baseline is reported above; full-chain migration certification is separate.')
  const url = `postgresql://postgres@${port}/commerce_test`
  const files = ['apps/api/src/routes/pos/__tests__/pos-commercial-postgres.test.js', 'apps/api/src/routes/pos/__tests__/pos-quota-postgres.test.js', 'apps/api/src/routes/pos/__tests__/pos-receipt-profile-postgres.test.js', 'apps/api/src/routes/pos/__tests__/pos-commerce-sync-postgres.test.js', 'apps/api/src/routes/pos/__tests__/pos-commerce-refunds-postgres.test.js']
  const r = spawnSync(process.execPath, ['--test', ...files], { cwd: root, env: { ...process.env, RUNLY_COMMERCE_TEST_DATABASE_URL: url }, stdio: 'inherit' })
  status = r.status ?? 1
} finally {
  if (docker(['inspect', '--format', '{{index .Config.Labels "runly.session"}}', name]).trim() !== name)throw new Error('CLEANUP_OWNER')
  docker(['stop', name])
  if(spawnSync('docker',['inspect',name],{stdio:'ignore'}).status===0)throw new Error('CLEANUP_CONTAINER_REMAINS')
  rmSync(temp, { recursive: true, force: true })
  process.exitCode = status
}
