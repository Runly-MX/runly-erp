#!/usr/bin/env node
// Stage 5.1: integrity under concurrent change, in the ISOLATED lab with the worker on the product topology. Each scenario freezes the
// real worker mid-job (docker pause), changes the world, then lets it finish, so the race is deterministic instead of lucky.
// Scenarios: revocation during OCR, version replacement during OCR, delete during searchable-PDF generation, Storage down while
// derivatives are deleted (purge) and recovery when Storage returns. Cleans only what it created (prefix cc-).
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { connect, docker, labEnv, run, sleep, startWorker, stopWorker, waitHealthy } from './lab.mjs';

const env = process.env, guard = labEnv(env);
if (!guard.ok) { console.error(guard.reason); process.exit(2); }
const out = path.resolve('docs/audits/content-intelligence-stage51'), pdfDir = path.resolve('.artifacts/content-intelligence/stage4c/pdf');
await mkdir(out, { recursive: true });
const checks = [], check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const psql = async sql => (await docker(['exec', env.CI_CONTENT_DB_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-Atq', '-c', sql])).trim();
const settings = Object.fromEntries((await readFile(env.CI_CONTENT_ENV_FILE, 'utf8')).split(/\r?\n/).filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const lab = await connect(env), kong = env.CI_CONTENT_KONG_URL, api = env.CI_CONTENT_API_URL;
const company = await psql("SELECT id FROM company WHERE slug='laboratorio-de-archivos'"), tag = randomBytes(3).toString('hex');
const password = `Cc-${randomBytes(9).toString('base64url')}`, created = { users: [] };
const mark = () => `HT${[0, 0, 0, 0].map(() => '23459'[Math.floor(Math.random() * 5)]).join('')}KX`; // no Q/Z/I/O/0/1/6/7/8: OCR-ambiguous glyphs would make a miss look like a defect
const W = lab.names.worker, denied = r => r.status >= 400 && r.status < 500;

const authAdmin = (route, body, method = 'POST') => fetch(`${kong}/auth/v1/admin/${route}`, { method, headers: { apikey: settings.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${settings.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
async function makeReader() {
  await psql("INSERT INTO role(key,name,system,updated_at) SELECT 'cc.reader','cc reader',false,now() WHERE NOT EXISTS (SELECT 1 FROM role WHERE key='cc.reader')");
  await psql("INSERT INTO role_permission(role_id,permission_id) SELECT r.id,p.id FROM role r, permission p WHERE r.key='cc.reader' AND p.key IN ('files.assets.read','files.access') AND NOT EXISTS (SELECT 1 FROM role_permission x WHERE x.role_id=r.id AND x.permission_id=p.id)");
  const email = `cc-reader-${tag}@content.example.test`, user = await (await authAdmin('users', { email, password, email_confirm: true })).json();
  created.users.push(user.id);
  const profile = await psql(`INSERT INTO user_profile(auth_user_id,display_name,email,username,updated_at) VALUES ('${user.id}','cc reader','${email}','cc-reader-${tag}',now()) RETURNING id`);
  await psql(`INSERT INTO membership(company_id,user_id,role_id,updated_at) VALUES ('${company}','${profile}',(SELECT id FROM role WHERE key='cc.reader'),now())`);
  const login = await (await fetch(`${kong}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: settings.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  return { profile, call: async route => { const r = await fetch(`${api}${route}`, { headers: { Authorization: `Bearer ${login.access_token}`, 'X-Runly-Company-Id': company } }); return { status: r.status, data: await r.json().catch(() => ({})) }; } };
}
const png = async text => Buffer.from((await run('docker', ['run', '--rm', '--network', 'none', '--mount', `type=bind,source=${path.resolve('apps/content-worker')},target=/app,readonly`, '--workdir', '/app', '--entrypoint', 'python3', env.CI_CONTENT_WORKER_IMAGE, '-c',
  `import corpus,io,base64,random\nb=io.BytesIO();corpus.render(${JSON.stringify(text)},46,random.Random(7)).save(b,'PNG');print(base64.b64encode(b.getvalue()).decode())`], { maxBuffer: 8_000_000 })).stdout.trim(), 'base64');
const upload = async (bytes, mime, name) => { const f = new FormData(); f.set('file', new Blob([bytes], { type: mime }), name); f.set('moduleKey', 'runly.files'); f.set('entityType', 'AtlasFile'); f.set('shareWithCompany', 'true'); return (await lab.request('/files/upload', { method: 'POST', body: f })).data.id; };
const info = id => lab.request(`/content/files/${id}`).then(r => r.data, () => ({}));
const until = async (pred, seconds = 120, step = 250) => { for (let t = 0; t < seconds * 1000; t += step) { const v = await pred(); if (v) return v; await sleep(step); } return null; };
const freezeWhen = async (pred, label) => { if (!await until(pred, 90, 100)) throw Error(`never reached: ${label}`); await docker(['pause', W]); };
const thaw = () => docker(['unpause', W]);
const search = async (caller, q) => (await caller(`/content/search?q=${encodeURIComponent(q)}&searchIn=ocr`)).data?.data?.map(h => h.fileId ?? h.id) ?? [];
const adminSearch = q => search(async r => ({ data: await lab.request(r) }), q);
const storageObjects = async id => Number(await psql(`SELECT count(*) FROM storage.objects WHERE name LIKE '%${id}%' AND name LIKE '%content-deriv%'`));
const derivatives = async id => Number(await psql(`SELECT count(*) FROM runly_content.derivative WHERE file_id='${id}'`));
const orphans = async () => Number(await psql('SELECT count(*) FROM runly_content.derivative_orphan'));
const forceMaintenance = () => psql("UPDATE runly_content.maintenance SET last_run=now()-interval '1 hour'");

let reader;
try {
  await lab.setPolicy({ profile: 'SMART', quality: 'balanced', automaticProcessing: true, historical: false, maxPending: 30 });
  reader = await makeReader();
  await startWorker(lab, env);
  check('setup: worker on the product topology answers and a reader identity signs in', Boolean(reader.profile));

  // C1. Access revoked while OCR is running. Extraction is a company process and may finish; the revoked user must never see it.
  {
    const marker = mark(), id = await upload(await png(`ETIQUETA\nSerial ${marker}\nZeta`), 'image/png', `cc-revoke-${tag}.png`);
    await freezeWhen(async () => (await info(id)).state === 'processing', 'processing (C1)');
    await psql(`UPDATE membership SET enabled=false WHERE user_id='${reader.profile}'`);
    check('C1. revoked while OCR is frozen mid-job: the reader is refused (result and search)', denied(await reader.call(`/content/files/${id}`)) && denied(await reader.call(`/content/search?q=${marker}&searchIn=ocr`)));
    await thaw();
    const state = await until(async () => ['done', 'failed'].includes((await info(id)).state) && (await info(id)).state);
    check('C1. extraction authorized by the company policy still completes', state === 'done', state);
    check('C1. the revoked user still sees nothing after completion', denied(await reader.call(`/content/files/${id}`)) && !(await search(reader.call, marker)).includes(id));
    check('C1. an authorized admin finds it by content', (await adminSearch(marker)).includes(id));
    await psql(`UPDATE membership SET enabled=true WHERE user_id='${reader.profile}'`);
    check('C1. permission restored: access returns at once (no stale cache)', (await reader.call(`/content/files/${id}`)).status === 200);
  }

  // C2. Version replaced while OCR of the old one runs: the stale result must not overwrite the new revision.
  {
    const old = mark(), fresh = mark(), id = await upload(await png(`VERSION VIEJA\nSerial ${old}`), 'image/png', `cc-replace-${tag}.png`);
    await freezeWhen(async () => (await info(id)).state === 'processing', 'processing (C2)');
    const form = new FormData(); form.set('file', new Blob([await png(`VERSION NUEVA\nSerial ${fresh}`)], { type: 'image/png' }), `cc-replace-${tag}.png`);
    const replaced = await lab.request(`/files/${id}/image-replace`, { method: 'POST', body: form }).then(() => ({ ok: true, status: 200 }), e => ({ ok: false, status: e.message }));
    check('C2. the file is replaced while the old version is being recognized', replaced.ok, replaced.status);
    await thaw();
    const state = await until(async () => { const d = await info(id); return d.state === 'done' && (d.pages ?? []).some(p => p.text.includes(fresh)) && 'done'; }, 150);
    const text = JSON.stringify((await info(id)).pages ?? []);
    check('C2. the current result is the NEW version', state === 'done' && text.includes(fresh));
    check('C2. the old version text never overwrites it (not in result, not searchable)', !text.includes(old) && !(await adminSearch(old)).includes(id));
    const revisions = (await psql(`SELECT string_agg(DISTINCT j.revision::text,',') FROM runly_content.page p JOIN runly_content.job j ON j.id=p.job_id WHERE j.file_id='${id}'`)).split(',').filter(Boolean);
    const current = await psql(`SELECT content_revision FROM file_asset WHERE id='${id}'`);
    check('C2. stored pages belong to the current revision only', revisions.length === 1 && revisions[0] === current, `pages revisions=${revisions} file revision=${current}`);
  }

  // C3. File disabled while its searchable PDF is generated: no copy remains available, no object is left behind.
  {
    const id = await upload(await readFile(path.join(pdfDir, 'scan-3p.pdf')), 'application/pdf', `cc-pdf-${tag}.pdf`);
    check('C3. scanned PDF recognized', await until(async () => (await info(id)).state === 'done' && 'done', 150) === 'done');
    await lab.request(`/content/files/${id}/searchable-pdf`, lab.json({}));
    await freezeWhen(async () => (await info(id)).searchablePdf?.state === 'processing', 'searchable pdf processing (C3)');
    await lab.request(`/files/${id}/enabled`, lab.json({ enabled: false }, 'PATCH'));
    await thaw(); await sleep(8000);
    await forceMaintenance(); await sleep(15000);
    const rows = await derivatives(id);
    check('C3. disabled mid-generation: no derivative row remains available', rows === 0 || Number(await psql(`SELECT count(*) FROM runly_content.derivative WHERE file_id='${id}' AND state='done'`)) === 0, `rows=${rows}`);
    check('C3. the link is refused', denied(await reader.call(`/content/files/${id}/searchable-pdf`)));
    check('C3. original untouched and recoverable (restore returns the file)', (await lab.request(`/files/${id}/enabled`, lab.json({ enabled: true }, 'PATCH')).then(() => true, () => false)));
    await until(async () => (await orphans()) === 0 && true, 60, 1000);
    const withObject = Number(await psql(`SELECT count(*) FROM runly_content.derivative WHERE file_id='${id}' AND storage_key IS NOT NULL`));
    check('C3. Storage objects of this file match the live derivative rows exactly (none orphaned)', await storageObjects(id) === withObject && await orphans() === 0, `objects=${await storageObjects(id)} rowsWithObject=${withObject} orphans=${await orphans()}`);
  }

  // C4. Storage interrupted while derivatives are deleted (admin purge); everything pending is retried when Storage returns.
  {
    const id = await upload(await readFile(path.join(pdfDir, 'scan-3p.pdf')), 'application/pdf', `cc-outage-${tag}.pdf`);
    await until(async () => (await info(id)).state === 'done' && 'done', 150);
    await lab.request(`/content/files/${id}/searchable-pdf`, lab.json({}));
    const ready = await until(async () => (await info(id)).searchablePdf?.state === 'done' && 'done', 150);
    check('C4. a derivative exists in Storage', ready === 'done' && await storageObjects(id) === 1, `objects=${await storageObjects(id)}`);
    const before = await orphans();
    await docker(['stop', lab.names.storage]);
    await lab.request('/content/admin/purge', lab.json({ confirm: 'PURGAR' })).catch(() => { });
    check('C4. Storage down during deletion: row gone, the object is recorded for a later retry', await derivatives(id) === 0 && (await orphans()) > before, `rows=${await derivatives(id)} orphans=${await orphans()}`);
    check('C4. an original is never touched by derivative cleanup', Number(await psql(`SELECT count(*) FROM file_asset WHERE id='${id}' AND enabled`)) === 1);
    await docker(['start', lab.names.storage]); await waitHealthy(lab, 120);
    await forceMaintenance();
    const drained = await until(async () => (await orphans()) === 0 && 'drained', 180, 2000);
    check('C4. Storage back: pending deletions complete without manual action', drained === 'drained' && await storageObjects(id) === 0, `orphans=${await orphans()} objects=${await storageObjects(id)}`);
    check('C4. no derivative is served for the purged file', denied(await reader.call(`/content/files/${id}/searchable-pdf`)));
  }
  check('summary: no job is left in an inconsistent state', Number(await psql("SELECT count(*) FROM runly_content.job WHERE state='processing' AND updated_at<now()-interval '10 minutes'")) === 0);
} finally {
  await docker(['unpause', W]).catch(() => { }); await docker(['start', lab.names.storage]).catch(() => { });
  await stopWorker(lab); await lab.restore();
  for (const id of created.users) await authAdmin(`users/${id}`, null, 'DELETE').catch(() => { });
  await psql(`DELETE FROM user_profile WHERE email LIKE 'cc-reader-${tag}@content.example.test'`).catch(() => { });
  const failed = checks.filter(c => !c.ok);
  await writeFile(path.join(out, 'vertical-concurrency.json'), JSON.stringify({ at: new Date().toISOString(), passed: checks.length - failed.length, total: checks.length, checks }, null, 2));
  console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length) process.exitCode = 1;
}
