// Run inside the authorized API container, from its API working directory:
// docker exec -i -w /app/apps/api "$API_CONTAINER" node --input-type=module < pilot-database.mjs
// No credentials, connection strings, configuration objects or business rows
// are emitted. Every database statement executes in a read-only transaction.
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
try {
  const report = { readOnly: true, node: process.versions.node,
    configured: Object.fromEntries(['RUNLY_MCP_ENABLED', 'RUNLY_MCP_PUBLIC_URL', 'RUNLY_MCP_WEB_URL', 'RUNLY_CONTENT_API_URL', 'RUNLY_CONTENT_WORKER_TOKEN'].map(key => [key, key === 'RUNLY_MCP_ENABLED' ? process.env[key] === 'true' : Boolean(process.env[key])])) };
  report.database = await db.$transaction(async tx => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    const migrations = await tx.$queryRawUnsafe('SELECT migration_name, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back FROM _prisma_migrations ORDER BY migration_name');
    const [tables] = await tx.$queryRawUnsafe("SELECT to_regclass('public.mcp_state') IS NOT NULL AS mcp, to_regclass('runly_content.worker') IS NOT NULL AS content_worker, to_regclass('runly_content.policy') IS NOT NULL AS content_policy");
    const companies = await tx.company.findMany({ where: { name: 'E2E' }, select: { id: true, enabled: true } });
    const workers = tables.content_worker ? await tx.$queryRawUnsafe("SELECT count(*)::int AS known, count(*) FILTER(WHERE heartbeat_at>now()-interval '90 seconds' AND capabilities->>'governor'='ready')::int AS recent_ready, extract(epoch FROM now()-max(heartbeat_at))::int AS newest_heartbeat_age_seconds FROM runly_content.worker") : [];
    const policies = tables.content_policy ? await tx.$queryRawUnsafe("SELECT scope, config->>'enabled' AS enabled, config->>'paused' AS paused FROM runly_content.policy WHERE scope='instance' OR scope IN(SELECT id::text FROM company WHERE name='E2E') ORDER BY scope") : [];
    return { migrations, tables, e2e: companies, workers, policies };
  }, { timeout: 15000 });
  for (const [name, load] of Object.entries({
    mcp: async () => { const { mcpConfig } = await import('./src/mcp/config.js'); return { effectiveEnabled: Boolean(mcpConfig(process.env, () => {})) }; },
    catalog: async () => { const { createCapabilityRegistry } = await import('./src/mcp/registry.js'); return { toolCount: createCapabilityRegistry({ prisma: db }).tools.length }; },
    moduleEngine: async () => { const { RME3_FEATURES } = await import('@runly/module-engine'); return { entityIntelligence: RME3_FEATURES?.entityIntelligence ?? null }; },
  })) {
    try { report[name] = await load(); } catch (error) { report[name] = { unavailable: true, code: /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'UNAVAILABLE' }; }
  }
  console.log(JSON.stringify(report, null, 2));
} finally { await db.$disconnect(); }
