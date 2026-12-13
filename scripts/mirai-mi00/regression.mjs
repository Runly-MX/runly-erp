import { spawnSync } from 'node:child_process';
const files = [
  'apps/api/src/services/ai/__tests__/ai-route-plan.test.js',
  'apps/api/src/services/ai/__tests__/ai-multicompany.test.js',
  'apps/api/src/services/ai/__tests__/context-builder.test.js',
  'apps/api/src/services/home-query/__tests__/home-query.test.js',
  'apps/api/src/services/home-query/__tests__/home-sources.test.js',
  'apps/api/src/services/home-query/__tests__/home-attachments.test.js',
  'apps/api/src/services/home-conversations/__tests__/memory-access.test.js',
  'apps/api/src/services/home-conversations/__tests__/service.test.js',
  'apps/api/src/routes/chat/__tests__/mirai-tool-loop-privacy.test.js',
  'apps/api/src/routes/chat/__tests__/mirai-history-access.test.js',
  'apps/api/src/routes/chat/__tests__/mirai-cancel.test.js',
  'apps/api/src/routes/chat/__tests__/mirai-vision.test.js',
  'apps/api/src/mcp/__tests__/universal-registry.test.js',
  'apps/api/src/mcp/__tests__/intelligence-transport.test.js',
  'apps/api/src/mcp/__tests__/intelligence-matching.test.js',
  'apps/api/src/mcp/__tests__/intelligence-reconcile.test.js',
];
const run = spawnSync(process.execPath, ['--test', ...files], { encoding: 'utf8', timeout: 120000, maxBuffer: 4*1024*1024 });
const text = run.stdout ?? '';
const count = key => Number(new RegExp(`^# ${key} (\\d+)$`, 'm').exec(text)?.[1] ?? 0);
console.log(JSON.stringify({ command: 'node --test <files>', files, exitCode: run.status,
  tests: count('tests'), pass: count('pass'), fail: count('fail'), skipped: count('skipped'),
  failures: [...text.matchAll(/^not ok \d+ - (.*)$/gm)].map(m=>m[1]),
  runnerError: run.error ? run.error.code : null, scope: 'Targeted existing tests; no PostgreSQL/Storage/worker/real providers.' },null,2));
process.exitCode = run.status === 0 ? 0 : 1;
