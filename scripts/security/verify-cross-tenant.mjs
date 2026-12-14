// Runs the opt-in cross-tenant suite against a DISPOSABLE stack (never the shared database).
//   node scripts/security/verify-cross-tenant.mjs
import { spawnSync } from 'node:child_process'
import { bootPurchasesStack } from './lib/home-stack.mjs'

const s = await bootPurchasesStack()
let status = 1
try {
  const { stack } = s
  const dbUrl = `postgresql://postgres:${stack.secret.SUPABASE_POSTGRES_PASSWORD}@127.0.0.1:${stack.ports.db}/postgres`
  const run = spawnSync(process.execPath, ['--test', 'apps/api/src/__tests__/cross-tenant/cross-tenant-security.test.js'], {
    stdio: 'inherit',
    env: {
      ...process.env, RUN_CROSS_TENANT_TESTS: '1', DATABASE_URL: dbUrl, DIRECT_URL: dbUrl, SUPABASE_URL: stack.urls.kong,
      SUPABASE_ANON_KEY: stack.secret.SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY: stack.secret.SUPABASE_SERVICE_ROLE_KEY,
      SUPABASE_JWT_SECRET: stack.secret.SUPABASE_JWT_SECRET, JWT_SECRET: stack.secret.SUPABASE_JWT_SECRET,
    },
  })
  status = run.status ?? 1
} finally {
  await s.close()
}
process.exit(status)
