import { spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

// Run in the owner's terminal. SSH may prompt there; credentials are never
// arguments, output fields or chat input. This script performs reads only.
const host = process.env.RUNLY_PILOT_SSH_HOST;
const names = { api: process.env.RUNLY_PILOT_API_CONTAINER, storage: process.env.RUNLY_PILOT_STORAGE_CONTAINER, worker: process.env.RUNLY_PILOT_CONTENT_CONTAINER };
if (!/^[a-z0-9][a-z0-9_.@-]*$/i.test(host ?? '') || Object.values(names).some(n => !/^[a-z0-9][a-z0-9_.-]*$/i.test(n ?? ''))) throw new Error('Set authorized SSH host and three exact container names in RUNLY_PILOT_* variables');
const ssh = command => {
  const r = spawnSync('ssh', ['-o', 'ConnectTimeout=10', '-T', host, command], { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('Read-only SSH diagnostic failed; no remote change was attempted');
  return JSON.parse(r.stdout);
};
const configuration = ['RUNLY_MCP_ENABLED', 'RUNLY_MCP_PUBLIC_URL', 'RUNLY_MCP_WEB_URL', 'RUNLY_CONTENT_API_URL'];
const report = { recordedAt: new Date().toISOString(), readOnly: true, containers: {} };
for (const [kind, name] of Object.entries(names)) {
  const [c] = ssh(`docker inspect --type=container ${name}`);
  const [image] = ssh(`docker image inspect ${c.Image}`);
  const env = Object.fromEntries((c.Config.Env ?? []).map(s => { const i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1)]; }));
  report.containers[kind] = { name, imageId: c.Image, configuredImage: c.Config.Image, digests: image.RepoDigests, sourceRevision: image.Config.Labels?.['org.opencontainers.image.revision'] ?? null, state: c.State.Status, health: c.State.Health?.Status ?? null,
    configuration: Object.fromEntries(configuration.filter(k => env[k] !== undefined).map(k => [k, env[k]])), workerCredentialConfigured: Boolean(env.RUNLY_CONTENT_WORKER_TOKEN) };
}
const code = `(async()=>{const {PrismaClient}=await import('@prisma/client');const {PrismaPg}=await import('@prisma/adapter-pg');const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});try{const data=await db.$transaction(async tx=>{await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');return{migrations:await tx.$queryRawUnsafe('SELECT migration_name,finished_at,rolled_back_at FROM _prisma_migrations ORDER BY started_at'),contentSchema:await tx.$queryRawUnsafe("SELECT to_regclass('runly_content.worker')::text AS worker"),e2e:await tx.company.findMany({where:{name:'E2E'},select:{id:true,name:true,enabled:true}})}});console.log(JSON.stringify(data))}finally{await db.$disconnect()}})()`;
const encoded = Buffer.from(code).toString('base64');
report.database = ssh(`docker exec -w /app/apps/api ${names.api} node --input-type=module -e "await eval(Buffer.from('${encoded}','base64').toString())"`);
const destination = path.resolve('.git/agent-sessions/m05d-pilot-state.json');
mkdirSync(path.dirname(destination), { recursive: true });
writeFileSync(destination, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
console.log('Private pilot state recorded under the Git session directory. Review locally; do not paste credentials or infrastructure values into public evidence. No update was performed.');
