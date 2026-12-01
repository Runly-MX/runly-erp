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
const TMPFS = Number(env.TMPFS_BYTES ?? 3 * 1024 * 1024);
await mkdir(out, { recursive: true });
const checks = [], check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const psql = async sql => (await docker(['exec', env.CI_CONTENT_DB_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-Atq', '-c', sql])).trim();
const lab = await connect(env), W = lab.names.worker;
const info = id => lab.request(`/content/files/${id}`).then(r => r.data, () => ({}));
const until = async (pred, seconds = 120, step = 500) => { for (let t = 0; t < seconds * 1000; t += step) { const v = await pred(); if (v) return v; await sleep(step); } return null; };
const upload = async (bytes, mime, name) => { const f = new FormData(); f.set('file', new Blob([bytes], { type: mime }), name); f.set('moduleKey', 'runly.files'); f.set('entityType', 'AtlasFile'); f.set('shareWithCompany', 'true'); return (await lab.request('/files/upload', { method: 'POST', body: f })).data.id; };
const tmpUsage = async () => Number((await docker(['exec', W, 'sh', '-c', 'du -sk /tmp | cut -f1']).catch(() => '-1')).trim());
const tmpEntries = async () => (await docker(['exec', W, 'sh', '-c', 'ls -A /tmp | wc -l']).catch(() => '-1')).trim();
const original = id => psql(`SELECT checksum||':'||size_bytes||':'||object_key||':'||enabled FROM file_asset WHERE id='${id}'`);

try {
  await lab.setPolicy({ profile: 'SMART', quality: 'balanced', automaticProcessing: true, historical: false, maxPending: 30 });
  await startWorker(lab, env, { tmpfsBytes: TMPFS });
  const mount = (await docker(['inspect', W, '--format', '{{json .HostConfig.Tmpfs}}'])).trim();
  check('setup: worker on the product topology with a small tmpfs', mount.includes(`size=${TMPFS}`), mount);

  const pdf = await readFile(path.join(pdfDir, 'scan-3p.pdf'));
  const big = await upload(pdf, 'application/pdf', `ts-scan-${Date.now()}.pdf`);
  const beforeBig = await original(big);
  const outcome = await until(async () => ['done', 'partial', 'failed', 'empty', 'unsupported'].includes((await info(big)).state) && (await info(big)).state, 180);
  const d = await info(big);
  console.log(`  scan outcome: state=${outcome} error=${d.errorCode ?? '-'} progress=${d.progress ?? '-'}`);
  check('1. the scan does not fit: it ends in a terminal state (no hang, no crash loop)', Boolean(outcome), outcome ?? 'timeout');
  check('1. the result is either complete OR a controlled failure code (never silently partial text as done)', outcome !== 'done' || (d.pages?.length ?? 0) >= 3, `${outcome}/${d.errorCode ?? ''}`);
  const attempts = Number(await psql(`SELECT coalesce(max(attempts),0) FROM runly_content.job WHERE file_id='${big}'`));
  check('2. retries are bounded', attempts <= 3, `attempts=${attempts}`);
  check('3. the original is byte-for-byte untouched (checksum, size, key)', await original(big) === beforeBig);
  const entries = await until(async () => (await tmpEntries()) === '0' && '0', 30, 1000);
  check('4. temporary files are removed after the failure', entries === '0', `entries=${await tmpEntries()} usedKB=${await tmpUsage()}`);
  const alive = await docker(['inspect', W, '--format', '{{.State.Running}} restarts={{.RestartCount}} oom={{.State.OOMKilled}}']);
  check('5. the worker is still running and was not OOM-killed', alive.startsWith('true') && alive.includes('oom=false'), alive.trim());

  // A derivative request under the same constraint: must end failed or done, never "done" without an object.
  await lab.request(`/content/files/${big}/searchable-pdf`, lab.json({})).catch(() => { });
  const copy = await until(async () => { const s = (await info(big)).searchablePdf?.state; return ['done', 'failed', 'cancelled'].includes(s) && s; }, 180);
  const row = await psql(`SELECT state||':'||coalesce(storage_key,'') FROM runly_content.derivative WHERE file_id='${big}' ORDER BY revision DESC LIMIT 1`);
  const objects = Number(await psql(`SELECT count(*) FROM storage.objects WHERE name LIKE '%${big}%' AND name LIKE '%content-deriv%'`));
  check('6. searchable copy: a terminal state and never a visible incomplete derivative', Boolean(copy) && (copy !== 'done' || objects === 1), `${copy} row=${row} objects=${objects}`);
  check('6. a failed copy leaves no Storage object behind', copy === 'done' || objects === 0, `objects=${objects}`);
  check('6. temp is clean again', await until(async () => (await tmpEntries()) === '0' && '0', 30, 1000) === '0');

  // The worker and the valid queue survive: a small image is still recognized under the same tiny tmpfs.
  const png = Buffer.from((await run('docker', ['run', '--rm', '--network', 'none', '--mount', `type=bind,source=${path.resolve('apps/content-worker')},target=/app,readonly`, '--workdir', '/app', '--entrypoint', 'python3', env.CI_CONTENT_WORKER_IMAGE, '-c',
    "import corpus,io,base64,random\nb=io.BytesIO();corpus.render('ETIQUETA\\nSerial TS5151',30,random.Random(3)).save(b,'PNG');print(base64.b64encode(b.getvalue()).decode())"], { maxBuffer: 4_000_000 })).stdout.trim(), 'base64');
  const small = await upload(png, 'image/png', `ts-small-${Date.now()}.png`);
  const ok = await until(async () => ['done', 'failed'].includes((await info(small)).state) && (await info(small)).state, 120);
  check('7. a valid small job completes after the exhaustion (no poisoned worker)', ok === 'done', ok);
  const orphanJobs = Number(await psql("SELECT count(*) FROM runly_content.job WHERE state='processing' AND updated_at<now()-interval '5 minutes'"));
  check('8. no job is left stuck in processing', orphanJobs === 0, `stuck=${orphanJobs}`);
} finally {
  await stopWorker(lab); await lab.restore();
  const failed = checks.filter(c => !c.ok);
  await writeFile(path.join(out, 'vertical-tmpfs.json'), JSON.stringify({ at: new Date().toISOString(), tmpfsBytes: TMPFS, passed: checks.length - failed.length, total: checks.length, checks }, null, 2));
  console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length) process.exitCode = 1;
}
