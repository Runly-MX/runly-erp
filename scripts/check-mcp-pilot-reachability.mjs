import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
// Existing developer tooling dependency; no install or production dependency.
const yaml = createRequire(require.resolve('eslint'))('js-yaml');
const sha = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(sha ?? '')) throw new Error('Provide exact candidate SHA');
const show = file => execFileSync('git', ['show', `${sha}:${file}`], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
const dockerfile = show('infra/docker/api.Dockerfile');
if (!dockerfile.includes("--filter runly-erp-starter --filter '@runly/api...' --filter '@runly/worker...' install --prod --offline")) throw new Error('Runtime dependency recipe changed; review roots');
const lock = yaml.load(show('pnpm-lock.yaml'));
const roots = ['.', 'apps/api', 'apps/worker'], pending = [], seen = new Set(), closure = new Set();
const snapshotKey = (name, version) => /^[@a-z]/i.test(version) ? version : `${name}@${version}`;
function importer(key) {
  if (seen.has(`importer:${key}`)) return;
  seen.add(`importer:${key}`);
  for (const [name, item] of Object.entries(lock.importers[key]?.dependencies ?? {})) {
    if (item.version.startsWith('link:')) importer(path.posix.normalize(path.posix.join(key, item.version.slice(5))));
    else pending.push(snapshotKey(name, item.version));
  }
}
roots.forEach(importer);
while (pending.length) {
  const key = pending.pop();
  if (seen.has(key)) continue;
  seen.add(key);
  const snapshot = lock.snapshots[key];
  if (!snapshot) throw new Error(`Unresolved snapshot ${key}`);
  closure.add(key);
  for (const [name, version] of Object.entries({ ...snapshot.dependencies, ...snapshot.optionalDependencies })) pending.push(snapshotKey(name, version));
}
const baseline = JSON.parse(readFileSync('docs/integrations/RUNLY_MCP_M05C_SECURITY.json', 'utf8'));
const report = { date: '2026-12-13', dependencySourceSha: sha, method: 'Exact committed lockfile production closure of API Dockerfile runtime-deps; includes optional dependencies conservatively', runtimeRoots: roots, snapshots: closure.size, imageScan: false,
  findings: baseline.findings.filter(f => f.status === 'OPEN_REVIEW_REQUIRED').map(f => ({ advisory: f.advisory, package: f.package, url: f.url,
    runtimeVersions: [...closure].filter(key => key.startsWith(`${f.package}@`)),
    classification: [...closure].some(key => key.startsWith(`${f.package}@`)) ? 'INCLUDED_REQUIRES_CALLSITE_REVIEW' : 'NOT_IN_API_RUNTIME_CLOSURE',
  })) };
writeFileSync('docs/integrations/RUNLY_MCP_M05D_DEPENDENCIES.json', JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ snapshots: closure.size, findings: report.findings.length, packagesInRuntime: [...new Set(report.findings.filter(f => f.runtimeVersions.length).map(f => f.package))] }));
