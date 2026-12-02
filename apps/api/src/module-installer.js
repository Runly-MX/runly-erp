// Module code installer process (install authority). Started by the `runly-module-installer` service of
// infra/installer/docker-compose.module-isolation.yml as uid 10002; never imports module code, serves no port.
import pg from 'pg'
import { codeIsolationEnabled, workModulesDir } from './lib/module-code-isolation.js'
import { createInstallerDatabase, createModuleCodeInstaller } from './services/module-code-installer.js'

const log = (...parts) => console.log('[module-installer]', ...parts)
const fail = (message) => { console.error(`[module-installer] ${message}`); process.exit(1) }

if (!codeIsolationEnabled()) fail('RUNLY_MODULE_CODE_ISOLATION=installer is required.')
// Fail closed: as root the installer would not be a separate authority and could not prove the split.
if (typeof process.getuid === 'function' && process.getuid() === 0) fail('refusing to run as root; start it with its own uid (10002).')
const activeDir = process.env.RUNLY_MODULES_DIR?.trim()
if (!activeDir) fail('RUNLY_MODULES_DIR (active tree) is required.')
const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL
if (!connectionString) fail('DATABASE_URL is required.')

const pool = new pg.Pool({ connectionString, max: 2 })
const installer = createModuleCodeInstaller({ workDir: workModulesDir(), activeDir, ...createInstallerDatabase(pool), log })
log('boot', JSON.stringify(await installer.adoptAndVerify()))

let stopping = false
const stop = async () => { stopping = true; await pool.end().catch(() => {}); process.exit(0) }
process.on('SIGTERM', stop)
process.on('SIGINT', stop)

while (!stopping) {
  try { await installer.processPending() } catch (error) { log('queue error', error.message) }
  await new Promise((resolve) => setTimeout(resolve, 250))
}
