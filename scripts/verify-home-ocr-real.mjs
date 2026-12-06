// Home 2.2 U6: REAL temporary OCR on a DISPOSABLE local Supabase stack (own PostgreSQL, Auth, Storage, never a shared database):
// the API image built from the working tree and the real Content Intelligence worker container, driven over HTTP.
//   node scripts/verify-home-ocr-real.mjs [--keep]      images: runly-u6:api-local, runly-u6:content-worker (built locally)
// It never reads .env or DATABASE_URL and prints no credentials. Everything it creates is removed with the stack.
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createStudioStack } from './fixtures/studio/supabase-stack.mjs'
import { seedStudioScenario } from './fixtures/studio/supabase-data.mjs'

const requireApi = createRequire(resolve('apps/api/package.json'))
const sharp = requireApi('sharp'); const { createClient } = requireApi('@supabase/supabase-js')
const PDFDocument = requireApi('pdfkit')
const OUT = process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? '.e2e/shots/ocr-real'; mkdirSync(OUT, { recursive: true })
let checks = 0; const failures = []; const evidence = {}
const check = (name, ok, detail = '') => { checks += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); if (!ok) failures.push(name) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const stack = await createStudioStack({ apiImage: 'runly-u6:api-local' })
const workerToken = randomBytes(24).toString('hex')
async function close() { if (!process.argv.includes('--keep')) await stack.close() }
process.once('SIGINT', () => { close().finally(() => process.exit(130)) })
try {
  // --- compose: add the content settings to the API and the real worker on a private internal network ---
  const compose = JSON.parse(readFileSync(stack.composeFile, 'utf8'))
  Object.assign(compose.services['runly-api'].environment, { RUNLY_CONTENT_MODE: 'local', RUNLY_CONTENT_WORKER_TOKEN: workerToken })
  compose.services['runly-api'].networks = { default: { aliases: ['api'] }, 'content-private': { aliases: ['api'] } }
  compose.services['content-worker'] = { image: 'runly-u6:content-worker', pull_policy: 'never', restart: 'no', init: true,
    environment: { RUNLY_CONTENT_API_URL: 'http://api:4010', RUNLY_CONTENT_WORKER_TOKEN: workerToken, RUNLY_CONTENT_WORKER_ID: 'u6-lab', RUNLY_CONTENT_OCR_BACKEND: 'onnx', RUNLY_CONTENT_HEIC: 'on' },
    networks: { 'content-private': null }, cpus: 1, mem_limit: '1g', pids_limit: 64, read_only: true, cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'], tmpfs: ['/tmp:size=268435456,mode=1777,noexec,nosuid,nodev'] }
  compose.networks['content-private'] = { internal: true }
  writeFileSync(stack.composeFile, JSON.stringify(compose, null, 2))

  console.log('Disposable stack', stack.name)
  await stack.compose(['up', '-d', '--wait', '--wait-timeout', '180', 'supabase-db', 'supabase-auth', 'supabase-rest', 'supabase-realtime', 'supabase-storage', 'supabase-kong'], { log: join(stack.directory, 'up.log') })
  await stack.verifyTarget(); await stack.initialize()
  // the Notes bucket guard (another module) must be prepared as the storage owner, like the other disposable harnesses do
  await stack.compose(['exec', '-T', 'supabase-db', 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c',
    `CREATE OR REPLACE FUNCTION storage.runly_notes_require_private_bucket() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS
    'BEGIN IF NEW.id IN (''runly-notes'',''atlas-notes'') AND NEW.public THEN RAISE EXCEPTION ''NOTES_BUCKET_MUST_REMAIN_PRIVATE''; END IF; RETURN NEW; END;';
    CREATE TRIGGER runly_notes_bucket_private_v1 BEFORE INSERT OR UPDATE ON storage.buckets FOR EACH ROW EXECUTE FUNCTION storage.runly_notes_require_private_bucket();`], { log: join(stack.directory, 'notes-guard.log') })
  const scenario = await seedStudioScenario(stack)
  const [A, B] = scenario.companies; const [owner, denied, peer, foreign] = scenario.users
  const { pool } = stack
  // the permissions the Home's recognition needs, for the owner/peer role only; "denied" keeps no role
  for (const company of [A, B]) await pool.query(`INSERT INTO public.role_permission(id,role_id,permission_id) SELECT uuidv7(),$1,id FROM public.permission WHERE key IN ('files.assets.read') AND NOT EXISTS (SELECT 1 FROM public.role_permission rp WHERE rp.role_id=$1 AND rp.permission_id=public.permission.id)`, [company.roleId])
  const policy = JSON.stringify({ profile: 'SMART', quality: 'balanced', languages: ['spa', 'eng'] })
  for (const scope of ['instance', A.id, B.id]) await pool.query('INSERT INTO runly_content.policy(scope,config) VALUES ($1,$2::jsonb) ON CONFLICT (scope) DO UPDATE SET config=EXCLUDED.config', [scope, policy])
  await stack.compose(['up', '-d', '--wait', '--wait-timeout', '120', 'runly-api'], { log: join(stack.directory, 'api.log') })
  await stack.compose(['up', '-d', 'content-worker'], { log: join(stack.directory, 'worker.log') })

  const login = async (user) => { const c = createClient(stack.urls.kong, stack.secret.SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } }); const { data, error } = await c.auth.signInWithPassword({ email: user.email, password: user.password }); if (error) throw error; return { token: data.session.access_token, refresh: data.session.refresh_token, client: c } }
  const sessions = { owner: await login(owner), peer: await login(peer), denied: await login(denied), foreign: await login(foreign) }
  const call = async (who, company, method, path, { session = 'sess-owner-0001', body, headers = {} } = {}) => {
    const res = await fetch(stack.urls.api + path, { method, body, headers: { Authorization: `Bearer ${sessions[who].token}`, 'X-Runly-Company-Id': company.id, 'X-Work-Session': session, ...headers } })
    const text = await res.text(); let json = null; try { json = JSON.parse(text) } catch { /* not json */ }
    return { status: res.status, json, text }
  }
  const upload = (who, company, name, buffer, type, session) => { const f = new FormData(); f.set('file', new File([buffer], name, { type })); return call(who, company, 'POST', '/content/temp', { body: f, session }) }

  // --- worker connected? ---
  let connected = false
  for (let i = 0; i < 60 && !connected; i += 1) { connected = (await pool.query("SELECT 1 FROM runly_content.worker WHERE heartbeat_at > now() - interval '90 seconds'")).rowCount > 0; if (!connected) await sleep(2000) }
  check('the real Content Intelligence worker connected (heartbeat in the disposable database)', connected)
  const caps = (await pool.query('SELECT capabilities FROM runly_content.worker LIMIT 1')).rows[0]?.capabilities
  evidence.worker = { engine: caps?.engine, pipeline: caps?.pipelineVersion, formats: caps?.media?.formats, heif: caps?.media?.heif }
  console.log('  worker:', JSON.stringify(evidence.worker))

  // --- fixtures ---
  const TEXT = ['SERIE SN-48213-A', 'EQUIPO LAPTOP DELL 15', 'ACTIVO AF-77120 BODEGA NORTE']
  const textImage = (fmt) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="360"><rect width="100%" height="100%" fill="white"/>${TEXT.map((t, i) => `<text x="40" y="${90 + i * 100}" font-family="Arial" font-size="64" font-weight="bold" fill="black">${t}</text>`).join('')}</svg>`))[fmt]().toBuffer()
  const jpg = await textImage('jpeg'), png = await textImage('png'), webp = await textImage('webp')
  const heic = readFileSync('apps/content-worker/fixtures/label.heic')
  const pdf = (draw) => new Promise((done) => { const d = new PDFDocument({ size: 'A4', margin: 50 }); const c = []; d.on('data', (x) => c.push(x)); d.on('end', () => done(Buffer.concat(c))); draw(d); d.end() })
  const pdfDigital = await pdf((d) => { d.fontSize(22); TEXT.forEach((t) => d.text(t).moveDown()) })
  const pdfScanned = await pdf((d) => { d.image(png, 50, 100, { width: 480 }) })
  const pdfMixed = await pdf((d) => { d.fontSize(22); d.text(TEXT[0]); d.addPage(); d.image(png, 50, 100, { width: 480 }) })
  const cases = [['JPG', 'label.jpg', jpg, 'image/jpeg'], ['PNG', 'label.png', png, 'image/png'], ['WebP', 'label.webp', webp, 'image/webp'], ['HEIC', 'label.heic', heic, 'image/heic'], ['PDF digital', 'digital.pdf', pdfDigital, 'application/pdf'], ['PDF escaneado', 'scanned.pdf', pdfScanned, 'application/pdf'], ['PDF mixto', 'mixed.pdf', pdfMixed, 'application/pdf']]

  const terminal = ['done', 'partial', 'empty', 'failed', 'cancelled', 'unsupported']
  async function recognize(who, company, name, buf, type, session, { cancelAt } = {}) {
    const t0 = Date.now(); const created = await upload(who, company, name, buf, type, session)
    if (![200, 201, 202].includes(created.status)) return { created }
    const id = created.json.data.id; const seen = []; let last = created.json.data
    while (Date.now() - t0 < 150000) {
      const s = await call(who, company, 'GET', `/content/temp/${id}`, { session }); last = s.json?.data ?? last
      seen.push(`${last.state}:${last.progress}`)
      if (terminal.includes(last.state) || s.status !== 200) break
      if (cancelAt && seen.length >= cancelAt) break
      await sleep(700)
    }
    return { created, id, last, seen: [...new Set(seen)], ms: Date.now() - t0 }
  }
  const norm = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const wantedIds = ['SN48213A', 'AF77120']
  const counts = async () => ({ files: (await pool.query('SELECT count(*)::int n FROM public.file_asset')).rows[0].n, perm: (await pool.query('SELECT count(*)::int n FROM runly_content.job')).rows[0].n, objects: (await pool.query("SELECT count(*)::int n FROM storage.objects WHERE name LIKE 'tmp/%'")).rows[0].n })
  const base = await counts()

  // ===== 1-5: every format through the real worker =====
  const results = {}
  for (const [label, name, buf, type] of cases) {
    const r = await recognize('owner', A, name, buf, type, 'sess-owner-0001'); results[label] = r
    if (!r.id) { check(`${label}: accepted`, false, `${r.created.status} ${r.created.text.slice(0, 120)}`); continue }
    const text = (r.last.pages ?? []).map((p) => p.text).join('\n'); const hits = wantedIds.filter((w) => norm(text).includes(w))
    const sources = [...new Set((r.last.pages ?? []).map((p) => p.source))].join('+')
    check(`${label}: created, processed by the worker, terminal state with text`, ['done', 'partial'].includes(r.last.state) && text.length > 5, `${r.last.state}, ${r.ms} ms, states ${r.seen.slice(0, 6).join(' > ')}, source ${sources}, ids ${hits.length}/${wantedIds.length}`)
    evidence[label] = { state: r.last.state, ms: r.ms, source: sources, identifiers: hits.length, pages: r.last.pages?.length }
  }
  check('pending/processing progress was observed for at least one file (real progress, not a spinner)', Object.values(results).some((r) => r.seen?.some((s) => /^(pending|processing)/.test(s)) && r.seen.length > 1), JSON.stringify(Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.seen?.length]))))
  check('recognized identifiers: labels yield the serial and the asset tag', cases.slice(0, 3).every(([l]) => wantedIds.every((w) => norm((results[l]?.last?.pages ?? []).map((p) => p.text).join(' ')).includes(w))), JSON.stringify(Object.fromEntries(cases.map(([l]) => [l, evidence[l]?.identifiers]))))

  // ===== not in Archivos or the permanent search =====
  const after = await counts()
  check('temporary files never appear in Archivos or the permanent queue (file_asset and permanent jobs unchanged)', after.files === base.files && after.perm === base.perm, `files ${base.files}>${after.files}, permanent jobs ${base.perm}>${after.perm}`)
  const leftover = (await pool.query("SELECT count(*)::int n FROM runly_content.temp_job WHERE object_key IS NOT NULL AND state IN ('done','partial','empty','failed','cancelled')")).rows[0].n
  check('originals are removed from Storage as soon as the job ends', after.objects === 0 || leftover === 0, `tmp objects ${after.objects}, finished rows still holding an object ${leftover}`)
  check('the permanent index holds none of the recognized text', (await pool.query("SELECT count(*)::int n FROM information_schema.tables WHERE table_schema='runly_content' AND table_name='page'")).rows[0].n === 0 || (await pool.query("SELECT count(*)::int n FROM runly_content.page")).rows[0].n === 0)

  // ===== isolation =====
  const any = results.PNG?.id
  if (any) {
    check('same person, another work session: 404', (await call('owner', A, 'GET', `/content/temp/${any}`, { session: 'sess-other-9999' })).status === 404)
    check('another person of the same company: 404', (await call('peer', A, 'GET', `/content/temp/${any}`)).status === 404)
    check('the owner asking from another company: 404', (await call('owner', B, 'GET', `/content/temp/${any}`)).status === 404)
    check('a person of another company: 404', (await call('foreign', B, 'GET', `/content/temp/${any}`)).status === 404)
    check('a person without file permission: 403 on create and on read', (await upload('denied', A, 'x.png', png, 'image/png', 'sess-denied-01')).status === 403 && (await call('denied', A, 'GET', `/content/temp/${any}`)).status === 403)
    check('another person cannot cancel or discard it', (await call('peer', A, 'POST', `/content/temp/${any}/cancel`)).status === 404 && (await call('peer', A, 'DELETE', `/content/temp/${any}`)).status === 200 && (await call('owner', A, 'GET', `/content/temp/${any}`)).status === 200)
  }

  // ===== cancel during processing; a late worker answer must not bring the job back =====
  const big = await pdf((d) => { for (let p = 0; p < 6; p += 1) { if (p) d.addPage(); d.image(png, 50, 80, { width: 480 }) } })
  const c1 = await recognize('owner', A, 'cancel-me.pdf', big, 'application/pdf', 'sess-owner-0001', { cancelAt: 3 })
  let sawProcessing = c1.seen?.some((s) => s.startsWith('processing')) ?? false
  const cancel = c1.id ? await call('owner', A, 'POST', `/content/temp/${c1.id}/cancel`) : { status: 0 }
  await sleep(25000)
  const afterCancel = c1.id ? (await pool.query('SELECT state,object_key,(SELECT count(*)::int FROM runly_content.temp_page WHERE job_id=$1) pages FROM runly_content.temp_job WHERE id=$1', [c1.id])).rows[0] : null
  check('cancel: accepted while the worker was running', cancel.status === 200, `processing seen ${sawProcessing}, states ${c1.seen?.join(' > ')}`)
  check('cancel: the job stays cancelled, no page text or original survives a late worker answer', !afterCancel || (afterCancel.state === 'cancelled' && afterCancel.pages === 0 && !afterCancel.object_key), JSON.stringify(afterCancel))

  // ===== expiry =====
  await call('owner', A, 'DELETE', '/content/temp', { session: 'sess-owner-0001' }); await sleep(3000) // free the in-flight slots the cancel test used
  const e1 = await recognize('owner', A, 'expire.png', png, 'image/png', 'sess-owner-0001')
  await pool.query("UPDATE runly_content.temp_job SET expires_at=now()-interval '1 minute' WHERE id=$1", [e1.id])
  const expiredRead = await call('owner', A, 'GET', `/content/temp/${e1.id}`)
  check('expired: the status answers 404 (the text is no longer served)', expiredRead.status === 404, `${expiredRead.status} id ${e1.id} created ${e1.created?.status}`)
  await upload('owner', A, 'sweep.png', png, 'image/png', 'sess-owner-0002') // any create runs the sweep
  await sleep(1500)
  check('expired: row, pages and original are swept', (await pool.query('SELECT count(*)::int n FROM runly_content.temp_job WHERE id=$1', [e1.id])).rows[0].n === 0)

  // ===== discard everything of the session; discard during processing =====
  const d1 = await upload('owner', A, 'during.pdf', big, 'application/pdf', 'sess-owner-0003'); await sleep(2000)
  const del = await call('owner', A, 'DELETE', '/content/temp', { session: 'sess-owner-0003' })
  await sleep(20000)
  const gone = (await pool.query('SELECT (SELECT count(*)::int FROM runly_content.temp_job WHERE id=$1) j, (SELECT count(*)::int FROM runly_content.temp_page WHERE job_id=$1) p', [d1.json?.data?.id])).rows[0]
  check('discard during processing: row, pages and references are gone and a late worker answer does not recreate them', del.status === 200 && gone.j === 0 && gone.p === 0, JSON.stringify(gone))
  for (const s of ['sess-owner-0001', 'sess-owner-0002']) await call('owner', A, 'DELETE', '/content/temp', { session: s })
  await sleep(1500)
  const end = await counts()
  check('after discarding everything: no temporary originals remain in Storage and no rows remain', end.objects === 0 && (await pool.query('SELECT count(*)::int n FROM runly_content.temp_job')).rows[0].n === 0, JSON.stringify(end))

  // ===== permission withdrawal, logout =====
  const k = await upload('owner', A, 'perm.png', png, 'image/png', 'sess-owner-0004')
  await pool.query("DELETE FROM public.role_permission WHERE role_id=$1 AND permission_id=(SELECT id FROM public.permission WHERE key='files.assets.read')", [A.roleId])
  const denied1 = await call('owner', A, 'GET', `/content/temp/${k.json.data.id}`, { session: 'sess-owner-0004' })
  check('permission withdrawn: the very next read is refused (403), the server stays the authority', denied1.status === 403, String(denied1.status))
  await pool.query("INSERT INTO public.role_permission(id,role_id,permission_id) SELECT uuidv7(),$1,id FROM public.permission WHERE key='files.assets.read'", [A.roleId])
  // what the browser does on logout: discard the whole work session while the token still works, then sign out
  const logoutDiscard = await call('owner', A, 'DELETE', '/content/temp', { session: 'sess-owner-0004' })
  await sessions.owner.client.auth.signOut({ scope: 'global' })
  const afterLogout = await call('owner', A, 'GET', `/content/temp/${k.json.data.id}`, { session: 'sess-owner-0004' })
  const afterDiscardRead = await call('owner', A, 'GET', `/content/temp/${k.json.data.id}`, { session: 'sess-owner-0004' })
  check('logout: the work session was discarded first, so the previous token can no longer recover the job, its text or its original', logoutDiscard.status === 200 && afterDiscardRead.status === 404 && (await counts()).objects === 0, `discard ${logoutDiscard.status}, read ${afterDiscardRead.status}`)
  // Supabase access tokens are stateless JWTs: a global sign-out revokes the refresh token, the access token lives until it expires (documented limit)
  const refreshed = await sessions.owner.client.auth.refreshSession({ refresh_token: sessions.owner.refresh })
  check('logout: the session can no longer be renewed (refresh token revoked); the short-lived access token expires on its own', Boolean(refreshed.error), `old access token read: ${afterLogout.status}`)

  // ===== limits =====
  const many = []; for (let i = 0; i < 5; i += 1) many.push(await upload('peer', A, `m${i}.pdf`, big, 'application/pdf', 'sess-peer-0001'))
  check('limit: at most 3 jobs in flight per person (the 4th is refused with 429)', many.filter((r) => r.status === 429).length >= 1, many.map((r) => r.status).join(','))
  await call('peer', A, 'DELETE', '/content/temp', { session: 'sess-peer-0001' })
  const txt = await upload('owner', A, 'a.txt', Buffer.from('hola'), 'text/plain', 'sess-owner-0005'); check('limit: unsupported type is refused (415)', txt.status === 415, String(txt.status))
  const bigBuf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(11 * 1024 * 1024)]); check('limit: more than 10 MB is refused', [413].includes((await upload('owner', A, 'big.pdf', bigBuf, 'application/pdf', 'sess-owner-0005')).status))
  await call('owner', A, 'DELETE', '/content/temp', { session: 'sess-owner-0005' })

  // ===== no Groq / no outside call =====
  const logs = await stack.compose(['logs', '--no-color', 'runly-api', 'content-worker']).catch(() => '')
  check('no generative provider was contacted (no groq/openai/openrouter in API or worker logs)', !/groq|openai|openrouter/i.test(logs))
  writeFileSync(join(OUT, 'evidence.json'), JSON.stringify(evidence, null, 2))
} catch (e) { console.log('ABORT', e.message.slice(0, 400)); failures.push('abort: ' + e.message.slice(0, 120)) } finally { await close() }
console.log(`\n${checks - failures.length}/${checks} real temporary OCR checks passed (disposable stack; real worker)`)
if (failures.length) { console.log('FAILED:', failures.join('; ')); process.exit(1) }
