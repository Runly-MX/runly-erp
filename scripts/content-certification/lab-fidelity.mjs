// Fidelity gates for the certification lab: a result is only evidence about the candidate when the services that produced it ARE the
// candidate. Every check throws with a precise message; nothing here touches another project's containers.
import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { docker, run } from './lab.mjs';

const root = path.resolve('.');
const WATCHED = ['apps/api/src', 'apps/content-worker', 'prisma/migrations', 'packages/validators', 'packages/core'];
const sha = buf => createHash('sha256').update(buf).digest('hex');
const git = async (...args) => (await run('git', args, { cwd: root })).stdout.trim();

async function newestMtime(dir) {
  let newest = { ms: 0, file: '' };
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__pycache__' || /\.test\.js$/.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const found = entry.isDirectory() ? await newestMtime(full) : { ms: (await stat(full)).mtimeMs, file: full };
    if (found.ms > newest.ms) newest = found;
  }
  return newest;
}

// One sentinel per migration: a catalog fact that is false when that migration is missing or an older shape of it is installed.
export const MIGRATION_SENTINELS = [
  ['20270115000000_content_intelligence', "SELECT to_regclass('runly_content.job') IS NOT NULL"],
  ['20270116000000_content_intelligence_consolidation', "SELECT to_regclass('runly_content.totals') IS NOT NULL"],
  ['20270117000000_content_intelligence_heic', "SELECT pg_get_functiondef('runly_content.enqueue_file()'::regprocedure) ILIKE '%heic%'"],
  ['20270118000000_content_searchable_pdf', "SELECT to_regclass('runly_content.derivative') IS NOT NULL"],
  ['20270119000000_content_derivative_reconcile', "SELECT to_regclass('runly_content.derivative_orphan') IS NOT NULL"],
  ['20270120000000_content_least_privilege', "SELECT NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='runly_content' AND (p.proacl IS NULL OR p.proacl::text ~ '(^\\{|,)=X'))"],
];

export async function verifyLabFidelity(env = process.env) {
  const report = { checks: [] };
  const ok = (name, detail) => report.checks.push({ name, detail });
  const fail = message => { throw Error(`LAB FIDELITY: ${message}. Refusing to certify against a service that is not the candidate (set CI_CONTENT_SKIP_FIDELITY=1 only for exploration; results are then not evidence).`); };

  // The candidate is CI_CONTENT_EXPECTED_SHA when given (HEAD may have moved for unrelated reasons), otherwise HEAD.
  report.head = await git('rev-parse', 'HEAD');
  report.sha = env.CI_CONTENT_EXPECTED_SHA ? await git('rev-parse', env.CI_CONTENT_EXPECTED_SHA).catch(() => fail(`CI_CONTENT_EXPECTED_SHA ${env.CI_CONTENT_EXPECTED_SHA} is not a commit here`)) : report.head;
  if (!(await run('git', ['merge-base', '--is-ancestor', report.sha, 'HEAD'], { cwd: root }).then(() => true, () => false))) fail(`candidate ${report.sha.slice(0, 9)} is not contained in HEAD ${report.head.slice(0, 9)}`);
  // API identity. Preferred: the container serves a git-archive snapshot (lab-api-snapshot.mjs) whose SHA file must equal HEAD, which
  // also isolates the lab from other sessions' uncommitted edits. Fallback: a live-tree mount must be newer than every source file.
  const [started, running, image] = (await docker(['inspect', env.CI_CONTENT_API_CONTAINER, '--format', '{{.State.StartedAt}}|{{.State.Running}}|{{.Image}}'])).trim().split('|');
  if (running !== 'true') fail(`API container ${env.CI_CONTENT_API_CONTAINER} is not running`);
  const source = (await docker(['inspect', env.CI_CONTENT_API_CONTAINER, '--format', '{{range .Mounts}}{{if eq .Destination "/app/apps/api/src"}}{{.Source}}{{end}}{{end}}'])).trim();
  const snapshotSha = await readFile(path.join(source, '..', '..', '..', 'SHA'), 'utf8').then(t => t.trim(), () => null);
  const served = ['apps/api/src', 'prisma', ...['core', 'module-compiler', 'module-engine', 'offline', 'preview-runtime', 'studio-interchange', 'validators'].map(p => `packages/${p}/src`)];
  const mounts = snapshotSha ? JSON.parse(await docker(['inspect', env.CI_CONTENT_API_CONTAINER, '--format', '{{json .Mounts}}'])) : [];
  const snapshotRoot = path.resolve(source, '..', '..', '..');
  const frozen = snapshotSha ? served.filter(p => mounts.some(m => m.Destination === `/app/${p}` && m.RW === false && path.resolve(m.Source) === path.resolve(snapshotRoot, p))) : [];
  // Other sessions may edit the working tree: only byte-pinned, read-only snapshot mounts can be excluded from the dirty check.
  const watched = WATCHED.filter(p => !frozen.some(base => p === base || p.startsWith(`${base}/`)));
  report.dirty = (await git('status', '--porcelain', '--', ...watched)).split(String.fromCharCode(10)).filter(Boolean);
  if (report.dirty.length && env.CI_CONTENT_ALLOW_DIRTY !== '1') fail(`uncommitted changes in watched paths (${report.dirty.length}: ${report.dirty.slice(0, 3).join('; ')}); commit them or set CI_CONTENT_ALLOW_DIRTY=1 to record the lab as "tree + local edits"`);
  ok('git', `${report.sha.slice(0, 9)}${report.dirty.length ? ` +${report.dirty.length} local edits` : ' clean'}`);
  if (snapshotSha) {
    // The snapshot serves only these paths; HEAD may have moved for unrelated reasons (other sessions), so compare the served trees.
    if (frozen.length !== served.length) fail(`candidate snapshot is not mounted read-only for ${served.filter(p => !frozen.includes(p)).join(', ')}`);
    const drift = [];
    for (const p of served) if (await git('rev-parse', `${snapshotSha}:${p}`) !== await git('rev-parse', `${report.sha}:${p}`)) drift.push(p);
    if (drift.length) fail(`API serves snapshot ${snapshotSha.slice(0, 9)} but the candidate ${report.sha.slice(0, 9)} differs in ${drift.join(', ')}; run lab-api-snapshot.mjs ${report.sha.slice(0, 9)} and recreate the API container`);
    ok('api', `snapshot of ${snapshotSha.slice(0, 9)} (git archive; served trees identical to the candidate ${report.sha.slice(0, 9)}), started ${started}, image ${image.slice(0, 19)}`);
  } else {
    const newest = await newestMtime(path.join(root, 'apps/api/src'));
    if (new Date(started).getTime() < newest.ms) fail(`API container started ${started} before ${path.relative(root, newest.file)} changed (${new Date(newest.ms).toISOString()}); restart it`);
    ok('api', `live tree, started ${started}, newer than every file in apps/api/src`);
  }
  report.apiImage = image;

  // Worker image: the files baked into the image must be byte-identical to the tree.
  const wantedWorker = sha(await readFile(path.join(root, 'apps/content-worker/worker.py')));
  const baked = (await docker(['run', '--rm', '--pull', 'never', '--network', 'none', '--read-only', '--memory', '64m', '--cpus', '0.25', '--pids-limit', '16',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--log-opt', 'max-size=10m', '--log-opt', 'max-file=3',
    '--label', 'project=runly', '--label', 'session=content-certification', '--label', `commit=${report.sha}`, '--label', 'purpose=worker-fidelity',
    '--label', `expires=${new Date(Date.now() + 3600000).toISOString()}`, '--entrypoint', 'sha256sum', env.CI_CONTENT_WORKER_IMAGE, '/app/worker.py'])).split(/\s+/)[0];
  if (baked !== wantedWorker) fail(`worker image ${env.CI_CONTENT_WORKER_IMAGE} contains worker.py ${baked.slice(0, 12)} but the tree has ${wantedWorker.slice(0, 12)}; rebuild the image`);
  report.workerImage = (await docker(['image', 'inspect', env.CI_CONTENT_WORKER_IMAGE, '--format', '{{.Id}}'])).trim();
  report.workerSha = baked; ok('worker', `image ${report.workerImage.slice(0, 19)}, worker.py ${baked.slice(0, 12)} matches the tree`);

  // Effective worker configuration: HEIC must be off (the shipped default) and the contract protocol must be one the API accepts.
  const workerEnv = new Map((await readFile(path.resolve(env.CI_CONTENT_WORKER_ENV_FILE ?? '.artifacts/content-intelligence/stage2-erp/worker.env'), 'utf8')).split(/\r?\n/).filter(Boolean).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  if ((workerEnv.get('RUNLY_CONTENT_HEIC') ?? 'off') !== 'off' && env.CI_CONTENT_ALLOW_HEIC !== '1') fail('worker.env enables HEIC; the lab must run the shipped default (off)');
  if ((workerEnv.get('RUNLY_CONTENT_WORKER_TOKEN') ?? '').length < 32) fail('worker token shorter than 32 characters');
  const protocol = Number(/'protocol':\s*(\d+)/.exec(await readFile(path.join(root, 'apps/content-worker/worker.py'), 'utf8'))?.[1]);
  const apiMin = Number(/protocol'\)::int,1\)>=(\d+)/.exec(await readFile(path.join(root, 'apps/api/src/services/content-intelligence/service.js'), 'utf8'))?.[1]);
  if (!(protocol >= apiMin)) fail(`worker protocol ${protocol} is below the API minimum ${apiMin}`);
  ok('contract', `worker protocol ${protocol} >= API minimum ${apiMin}; HEIC off; token length ok`);

  // Applied migrations, judged from the catalog of the database the API actually uses.
  const missing = [];
  for (const [name, query] of MIGRATION_SENTINELS) {
    if (!(await readFile(path.join(root, 'prisma/migrations', name, 'migration.sql')).then(() => true, () => false))) fail(`migration ${name} is not in the tree`);
    const out = (await docker(['exec', env.CI_CONTENT_DB_CONTAINER, 'psql', '-U', 'postgres', '-d', env.CI_CONTENT_DB_NAME ?? 'postgres', '-At', '-c', query]).catch(e => `ERR ${e.message}`)).trim();
    if (out !== 't') missing.push(name);
  }
  if (missing.length) fail(`migrations not reflected in the lab database: ${missing.join(', ')}`);
  ok('migrations', `${MIGRATION_SENTINELS.length} content migrations reflected in the catalog`);
  return report;
}

// Product topology: the worker sits on an internal network shared only with the API (alias "api"). This probe runs INSIDE the worker.
export async function probeWorkerTopology(workerName, env = process.env) {
  const dbIp = (await docker(['inspect', env.CI_CONTENT_DB_CONTAINER, '--format', '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}'])).trim().split(' ')[0];
  const targets = [['api', 'api', 4010, true], ['db-name', env.CI_CONTENT_DB_CONTAINER, 5432, false], ['db-ip', dbIp, 5432, false], ['storage', env.CI_CONTENT_STORAGE_CONTAINER, 5000, false],
    ['kong', 'runly-content-ci-supabase-kong', 8000, false], ['internet-ip', env.CI_CONTENT_PROBE_PUBLIC_IP ?? [1, 1, 1, 1].join('.'), 443, false], ['internet-name', 'example.com', 443, false]];
  const script = `import socket,json
out={}
for k,h,p in ${JSON.stringify(targets.map(([k, h, p]) => [k, h, p]))}:
    try:
        socket.create_connection((h,p),timeout=3).close(); out[k]=True
    except Exception: out[k]=False
print(json.dumps(out))`;
  const reached = JSON.parse((await docker(['exec', workerName, 'python3', '-c', script])).trim());
  const violations = targets.filter(([k, , , allowed]) => reached[k] !== allowed).map(([k, , , allowed]) => `${k}: expected ${allowed ? 'reachable' : 'unreachable'}`);
  if (violations.length) throw Error(`LAB FIDELITY: worker topology differs from the product (${violations.join('; ')})`);
  return reached;
}
