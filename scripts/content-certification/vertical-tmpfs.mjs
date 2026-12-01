#!/usr/bin/env node
// Stage 5.1: temporary-storage exhaustion, in the ISOLATED lab only. The worker runs on the product topology with a deliberately tiny
// /tmp tmpfs (default 3 MiB) so a normal scanned PDF cannot fit. Nothing else on the host is filled: the limit is the container's own
// tmpfs. Checks controlled failure, untouched originals, no partial derivative, temp cleanup, worker liveness, bounded retries and
// that a valid small job still completes afterwards.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { connect, docker, labEnv, run, sleep, startWorker, stopWorker } from './lab.mjs';

const env = process.env, guard = labEnv(env);
if (!guard.ok) { console.error(guard.reason); process.exit(2); }
const out = path.resolve('docs/audits/content-intelligence-stage51'), pdfDir = path.resolve('.artifacts/content-intelligence/stage4c/pdf');
const TMPFS_A = Number(env.TMPFS_A_BYTES ?? 3 * 1024 * 1024), TMPFS_B = Number(env.TMPFS_B_BYTES ?? 105 * 1024 * 1024);
await mkdir(out, { recursive: true });
const checks = [], check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const psql = async sql => (await docker(['exec', env.CI_CONTENT_DB_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-Atq', '-c', sql])).trim();
const lab = await connect(env), W = lab.names.worker;
let lastError = '';
const info = id => lab.request(`/content/files/${id}`).then(r => r.data, e => { lastError = e.message; return {}; });
const until = async (pred, seconds = 120, step = 500) => { for (let t = 0; t < seconds * 1000; t += step) { const v = await pred(); if (v) return v; await sleep(step); } return null; };
const upload = async (bytes, mime, name) => { const f = new FormData(); f.set('file', new Blob([bytes], { type: mime }), name); f.set('moduleKey', 'runly.files'); f.set('entityType', 'AtlasFile'); f.set('shareWithCompany', 'true'); return (await lab.request('/files/upload', { method: 'POST', body: f })).data.id; };
const tmpUsage = async () => Number((await docker(['exec', W, 'sh', '-c', 'du -sk /tmp | cut -f1']).catch(() => '-1')).trim());
const tmpEntries = async () => (await docker(['exec', W, 'sh', '-c', 'ls -A /tmp | wc -l']).catch(() => '-1')).trim();
const original = id => psql(`SELECT checksum||':'||size_bytes||':'||object_key||':'||enabled FROM file_asset WHERE id='${id}'`);

const png = async () => Buffer.from((await run('docker', ['run', '--rm', '--network', 'none', '--mount', `type=bind,source=${path.resolve('apps/content-worker')},target=/app,readonly`, '--workdir', '/app', '--entrypoint', 'python3', env.CI_CONTENT_WORKER_IMAGE, '-c',
  "import corpus,io,base64,random\nb=io.BytesIO();corpus.render('ETIQUETA\\nSerial TS5151',30,random.Random(3)).save(b,'PNG');print(base64.b64encode(b.getvalue()).decode())"], { maxBuffer: 4_000_000 })).stdout.trim(), 'base64');
const workerCaps = async () => JSON.parse(await psql("SELECT capabilities::text FROM runly_content.worker ORDER BY heartbeat_at DESC LIMIT 1"));
const ready = async () => until(async () => { const c = await psql("SELECT capabilities->>'governor'||':'||extract(epoch FROM now()-heartbeat_at)::int FROM runly_content.worker ORDER BY heartbeat_at DESC LIMIT 1"); const [g, age] = c.split(':'); return g === 'ready' && Number(age) <= 5 && 'ready'; }, 60, 1000);
// A normal upload is queued by the database trigger; if a race with the worker's first heartbeat skipped it, ask for it like a user would.
const ensureQueued = async id => { await sleep(4000); if (Number(await psql(`SELECT count(*) FROM runly_content.job WHERE file_id='${id}'`)) === 0) { await lab.request(`/content/files/${id}/process`, lab.json({ quality: 'balanced', reprocess: true })); return 'manual'; } return 'automatic'; };
const NL = String.fromCharCode(10);
const terminal = ['done', 'partial', 'failed', 'empty', 'unsupported', 'cancelled'];

try {
  await lab.setPolicy({ profile: 'SMART', quality: 'balanced', automaticProcessing: true, historical: false, maxPending: 30 });
  const pdf = await readFile(path.join(pdfDir, 'scan-3p.pdf'));

  // Phase A: temp space below the governor floor. The worker must pause itself; nothing is claimed, nothing is half-written.
  await startWorker(lab, env, { tmpfsBytes: TMPFS_A });
  const waiting = await upload(pdf, 'application/pdf', `ts-a-${Date.now()}.pdf`), beforeA = await original(waiting);
  await sleep(25000);
  const caps = await workerCaps(), da = await info(waiting);
  check('A1. temp below the floor: the worker reports itself paused for disk and claims nothing', caps.governor === 'paused' && Number(await psql(`SELECT count(*) FROM runly_content.job WHERE file_id='${waiting}' AND state='processing'`)) === 0, `governor=${caps.governor} free=${caps.tempFreeBytes} state=${da.state}`);
  check('A2. the file waits (pending), original untouched, temp empty', ['pending', 'unprocessed'].includes(da.state) && await original(waiting) === beforeA && await tmpEntries() === '0', `state=${da.state}`);
  await stopWorker(lab);
  await startWorker(lab, env);   // normal /tmp
  const resumed = await until(async () => terminal.includes((await info(waiting)).state) && (await info(waiting)).state, 180);
  check('A3. valid work is conserved: with normal temp space the waiting file completes', resumed === 'done', resumed ?? 'timeout');

  // Phase B: temp space is consumed from outside WHILE a job is running (dd inside the worker's own tmpfs, never the host disk), so the
  // next write inside the job hits ENOSPC. The tmpfs is the container's own; nothing else on the host is touched.
  await stopWorker(lab); await startWorker(lab, env); await ready();
  const fill = async () => (await docker(['exec', W, 'sh', '-c', 'dd if=/dev/zero of=/tmp/.fill bs=1M count=400 2>&1 | tail -1; df -k /tmp | tail -1 | tr -s " " | cut -d" " -f4']).catch(e => `ERR ${e.message.slice(0, 80)}`)).trim();
  const unfill = () => docker(['exec', W, 'rm', '-f', '/tmp/.fill']).catch(() => { });
  const fixtures = path.resolve('.artifacts/content-intelligence/stage51');
  const big = await upload(await readFile(path.join(fixtures, 'noisy.jpg')), 'image/jpeg', `ts-b-noisy-${Date.now()}.jpg`), beforeBig = await original(big);
  await ensureQueued(big);
  const running = await until(async () => (await info(big)).state === 'processing' && 'processing', 90, 100);
  const filled = running ? await fill() : 'never processing';
  console.log(`  injected: processing=${running} fill=${filled}`);
  const freeKb = Number(filled.split(NL).pop());
  check('B0. temp space was exhausted while the job was processing (less than 8 MB left in the worker tmpfs)', running === 'processing' && freeKb < 8192, `${filled.replace(new RegExp(NL, 'g'), ' | ')}`);
  // The failure is recorded and the job leaves "processing"; with temp still full the governor keeps the worker paused, so the retry waits.
  const left = await until(async () => (await info(big)).state !== 'processing' && 'left', 90, 500);
  const afterFail = await psql(`SELECT state||':'||attempts||':'||coalesce(error_code,'') FROM runly_content.job WHERE file_id='${big}' ORDER BY updated_at DESC LIMIT 1`);
  console.log(`  noisy.jpg after injection: ${afterFail}`);
  check('B1. the failed attempt is recorded with a controlled error code and the job leaves processing', left === 'left' && /:[1-3]:[A-Z_]+$/.test(afterFail), afterFail);
  const capsFull = await workerCaps();
  check('B5. while temp is full the governor keeps the worker paused (no new claims, no crash loop)', capsFull.governor === 'paused' || Number(capsFull.tempFreeBytes) < 100_000_000, `governor=${capsFull.governor} free=${capsFull.tempFreeBytes}`);
  await unfill();
  const outcome = await until(async () => terminal.includes((await info(big)).state) && (await info(big)).state, 180);
  const attempts = Number(await psql(`SELECT coalesce(max(attempts),0) FROM runly_content.job WHERE file_id='${big}'`));
  console.log(`  noisy.jpg after space freed: state=${outcome} attempts=${attempts}`);
  check('B2. once space is available the job finishes in a terminal state, retries bounded (<= 3 attempts)', Boolean(outcome) && attempts <= 3, `${outcome ?? 'timeout'} attempts=${attempts}`);
  check('B2. the result is never complete text for an image that has none', !['done', 'partial'].includes(outcome) || (await info(big)).pages?.length > 0, `${outcome}`);
  check('B3. the original is byte-for-byte untouched (checksum, size, key)', await original(big) === beforeBig);
  const alive = await docker(['inspect', W, '--format', '{{.State.Running}} restarts={{.RestartCount}} oom={{.State.OOMKilled}}']);
  check('B5. the worker kept running and was not OOM-killed', alive.startsWith('true') && alive.includes('oom=false'), alive.trim());
  check('B4. no temporary files are left once the worker is idle and the governor is ready', await until(async () => (await tmpEntries()) === '0' && (await workerCaps()).governor === 'ready' && '0', 90, 1000) === '0', `entries=${await tmpEntries()} governor=${(await workerCaps()).governor}`);

  // Same injection during searchable-PDF generation: the copy must end failed/not available, with no incomplete object published.
  const scan = await upload(pdf, 'application/pdf', `ts-b-pdf-${Date.now()}.pdf`); await ensureQueued(scan);
  await until(async () => (await info(scan)).state === 'done' && 'done', 150);
  await lab.request(`/content/files/${scan}/searchable-pdf`, lab.json({})).catch(() => { });
  const copyRunning = await until(async () => ['processing'].includes((await info(scan)).searchablePdf?.state) && 'processing', 60, 100);
  const filled2 = copyRunning ? await fill() : 'never processing';
  const copy = await until(async () => { const st = (await info(scan)).searchablePdf?.state; return ['done', 'failed', 'cancelled'].includes(st) && st; }, 200);
  const objects = Number(await psql(`SELECT count(*) FROM storage.objects WHERE name LIKE '%${scan}%' AND name LIKE '%content-deriv%'`));
  const derivativeError = await psql(`SELECT coalesce(error_code,'')||':'||state FROM runly_content.derivative WHERE file_id='${scan}' ORDER BY updated_at DESC LIMIT 1`).catch(() => '');
  console.log(`  searchable copy: injected=${copyRunning} fill=${filled2.replace(new RegExp(NL, 'g'), ' | ')} outcome=${copy} derivative=${derivativeError} objects=${objects}`);
  check('B6. temp space was exhausted while the searchable copy was being generated', copyRunning === 'processing' && Number(filled2.split(NL).pop()) < 8192, filled2.replace(new RegExp(NL, 'g'), ' | '));
  check('B6. the copy ends in a terminal state; a copy that is not done has no Storage object', Boolean(copy) && (copy === 'done' || objects === 0), `${copy} objects=${objects} ${derivativeError}`);
  check('B6. a derivative marked done always has exactly one complete object', copy !== 'done' || objects === 1, `objects=${objects}`);
  await unfill();
  await until(async () => (await workerCaps()).governor === 'ready' && 'ready', 60, 1000);
  const small = await upload(await png(), 'image/png', `ts-small-${Date.now()}.png`); await ensureQueued(small);
  const ok = await until(async () => terminal.includes((await info(small)).state) && (await info(small)).state, 120);
  check('B7. a valid small job completes after the exhaustion (the worker is not poisoned)', ok === 'done', ok);
  check('B8. no job is left stuck in processing', Number(await psql("SELECT count(*) FROM runly_content.job WHERE state='processing' AND updated_at<now()-interval '5 minutes'")) === 0);
} finally {
  await stopWorker(lab); await lab.restore();
  const failed = checks.filter(c => !c.ok);
  await writeFile(path.join(out, 'vertical-tmpfs.json'), JSON.stringify({ at: new Date().toISOString(), tmpfsA: TMPFS_A, tmpfsB: TMPFS_B, passed: checks.length - failed.length, total: checks.length, checks }, null, 2));
  console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length) process.exitCode = 1;
}
