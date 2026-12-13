import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const root = new URL('../../', import.meta.url);
const paths = [
  'apps/api/src/index.js',
  'apps/desktop/src/app/home/WorkspaceHome.jsx',
  'apps/desktop/src/app/home/HomeComposer.jsx',
  'apps/desktop/src/app/home/HomeAttachmentWorkspace.jsx',
  'apps/desktop/src/app/home/conversation/useHomeConversation.js',
  'apps/desktop/src/lib/universal/query/grammar.js',
  'apps/desktop/src/lib/universal/intents.js',
  'apps/api/src/routes/home-query-routes.js',
  'apps/api/src/routes/home-conversations-routes.js',
  'apps/api/src/services/home-query/index.js',
  'apps/api/src/services/home-query/plan.js',
  'apps/api/src/services/home-query/inventory-terms.js',
  'apps/api/src/services/home-query/attachments.js',
  'apps/api/src/services/home-query/sources/index.js',
  'apps/api/src/services/home-query/sources/inventory.js',
  'apps/api/src/services/home-query/sources/fleet.js',
  'apps/api/src/services/home-query/sources/purchases.js',
  'apps/api/src/services/home-query/sources/work.js',
  'apps/api/src/services/home-query/sources/builder.js',
  'apps/api/src/services/home-conversations/service.js',
  'apps/api/src/services/home-conversations/memory.js',
  'apps/api/src/services/home-conversations/access.js',
  'apps/api/src/routes/chat/mirai-home-turn.js',
  'apps/api/src/routes/chat/mirai-tool-loop.js',
  'apps/api/src/routes/chat/mirai-module-tools.js',
  'apps/api/src/routes/chat/mirai-actions-wiring.js',
  'apps/api/src/routes/chat/mirai-service.js',
  'apps/api/src/routes/chat/mirai-vision.js',
  'apps/api/src/routes/chat/mirai-federated-search.js',
  'apps/api/src/services/ai/ai-route-plan.js',
  'apps/api/src/services/ai/ai-router.js',
  'apps/api/src/services/ai/ai-task-profiles.js',
  'apps/api/src/services/ai/ai-runtime.js',
  'apps/api/src/services/ai/ai-effective.js',
  'apps/api/src/services/ai/ai-settings.js',
  'apps/api/src/services/ai/ai-client.js',
  'apps/api/src/services/ai/context-builder.js',
  'apps/api/src/services/ai/budget.js',
  'apps/api/src/services/ai/ai-usage.js',
  'apps/api/src/services/ai/gateway/model-catalog.js',
  'apps/api/src/services/ai/attachment-reader.js',
  'apps/api/src/services/search/index.js',
  'apps/api/src/services/search/run-search.js',
  'apps/api/src/services/content-intelligence/service.js',
  'apps/api/src/services/content-intelligence/policy.js',
  'apps/api/src/services/content-intelligence/temp-jobs.js',
  'apps/api/src/services/content-intelligence/search-query.js',
  'apps/content-worker/worker.py',
  'apps/content-worker/media.py',
  'apps/content-worker/neural.py',
  'apps/api/src/mcp/registry.js',
  'apps/api/src/mcp/capability-facade.js',
  'apps/api/src/mcp/domain-runtime.js',
  'apps/api/src/mcp/access.js',
  'apps/api/src/mcp/intelligence-runtime.js',
  'apps/api/src/mcp/intelligence-tools.js',
  'apps/api/src/mcp/adapters/module-actions.js',
  'apps/api/src/services/intelligence/capability-registry.js',
  'apps/api/src/services/intelligence/extract-document.js',
  'apps/api/src/services/intelligence/file-search.js',
  'apps/api/src/services/intelligence/matching.js',
  'apps/api/src/services/intelligence/reconcile.js',
  'apps/api/src/services/intelligence/store.js',
];
const rows = [];
for (const path of paths) {
  const bytes = await readFile(new URL(path, root));
  const lines = bytes.toString('utf8').split('\n');
  const anchors = lines.flatMap((line,i) => {
    const match = /(?:export (?:async )?function|^\s*(?:async )?function|^def)\s+(\w+)/.exec(line);
    return match ? [{ symbol: match[1], line: i+1 }] : [];
  });
  rows.push({ path, sha256: createHash('sha256').update(bytes).digest('hex'), lines: lines.length, anchors });
}
if (process.argv.includes('--check')) {
  const stored = JSON.parse(await readFile(new URL('docs/mirai-3/evidence/sources.json',root),'utf8'));
  const changed = rows.filter((r,i) => r.sha256 !== stored[i]?.sha256).map(r=>r.path);
  console.log(JSON.stringify({ sourceFiles: rows.length, changed }));
  process.exitCode = changed.length ? 1 : 0;
} else {
  await writeFile(new URL('docs/mirai-3/evidence/sources.json',root),JSON.stringify(rows,null,2)+'\n');
  await writeFile(new URL('docs/mirai-3/evidence/sources.md',root),'# Fuentes auditadas y anclas\n\nBase MI00: `d3ee3caa4e0b48d99e277e1e7957981988958642`. Las referencias son a código local, no prueban activación. Hash SHA-256 completo en sources.json.\n\n'+
    rows.map(r=>`## ${r.path}\n\n[Archivo](../../../${r.path}) · ${r.lines} líneas · SHA-256 \`${r.sha256}\`\n\n${r.anchors.map(a=>`- \`${a.symbol}\`: línea ${a.line}`).join('\n') || 'Sin función nombrada detectable; leer cableado del archivo.'}`).join('\n\n')+'\n');
  console.log(JSON.stringify({ sourceFiles: rows.length }));
}
