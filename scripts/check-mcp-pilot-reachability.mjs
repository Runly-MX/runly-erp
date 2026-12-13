import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
// Existing developer tooling dependency; no install or production dependency.
const yaml = createRequire(require.resolve('eslint'))('js-yaml');
const sha = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(sha ?? '')) throw new Error('Provide exact candidate SHA');
const option = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const auditFile = option('audit');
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
const auditBytes = auditFile ? readFileSync(auditFile) : null;
const audit = auditBytes ? JSON.parse(auditBytes.toString(auditBytes[0] === 255 && auditBytes[1] === 254 ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '')) : null;
if (audit && (!audit.metadata?.vulnerabilities || !audit.advisories || audit.error)) throw new Error('Audit response incomplete; do not certify an unavailable registry');
const baseline = audit ? { findings: Object.values(audit.advisories).map(a => ({ advisory: a.github_advisory_id, package: a.module_name, url: a.url, severity: a.severity, range: a.vulnerable_versions, fixed: a.patched_versions, status: 'OPEN_REVIEW_REQUIRED' })) } : JSON.parse(readFileSync('docs/integrations/RUNLY_MCP_M05C_SECURITY.json', 'utf8'));
const report = { date: '2026-12-13', dependencySourceSha: sha, method: 'Exact committed lockfile production closure of API Dockerfile runtime-deps; includes optional dependencies conservatively', runtimeRoots: roots, snapshots: closure.size, imageScan: false, ...(audit ? { currentRegistryAudit: true, counts: audit.metadata.vulnerabilities, releaseArtifactScanned: false } : {}),
  findings: baseline.findings.filter(f => f.status === 'OPEN_REVIEW_REQUIRED').map(f => ({ advisory: f.advisory, package: f.package, url: f.url,
    ...(audit ? { severity: f.severity, affectedRange: f.range, patchedRange: f.fixed } : {}), runtimeVersions: [...closure].filter(key => key.startsWith(`${f.package}@`)),
    classification: [...closure].some(key => key.startsWith(`${f.package}@`)) ? 'INCLUDED_REQUIRES_CALLSITE_REVIEW' : 'NOT_IN_API_RUNTIME_CLOSURE',
  })) };
writeFileSync(option('output') ?? 'docs/integrations/RUNLY_MCP_M05D_DEPENDENCIES.json', JSON.stringify(report, null, 2) + '\n');
if (option('sbom')) {
  const components = [...closure].sort().map(key => {
    const at = key.indexOf('@', 1), name = key.slice(0, at), version = key.slice(at + 1).split('(')[0];
    return { type: 'library', 'bom-ref': key, name, version, purl: `pkg:npm/${encodeURIComponent(name).replace('%2F', '/')}@${encodeURIComponent(version)}` };
  });
  writeFileSync(option('sbom'), JSON.stringify({ bomFormat: 'CycloneDX', specVersion: '1.6', version: 1,
    metadata: { component: { type: 'application', name: 'Runly MCP API source dependency closure', version: sha }, properties: [
      { name: 'runly:scope', value: 'Committed lockfile source inventory only; not an image SBOM or vulnerability clearance' },
      { name: 'runly:lockfile:sha256', value: createHash('sha256').update(show('pnpm-lock.yaml')).digest('hex') },
    ] }, components }, null, 2) + '\n');
}
console.log(JSON.stringify({ snapshots: closure.size, findings: report.findings.length, packagesInRuntime: [...new Set(report.findings.filter(f => f.runtimeVersions.length).map(f => f.package))] }));
