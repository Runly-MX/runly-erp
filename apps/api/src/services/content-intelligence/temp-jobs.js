// Temporary Content Intelligence jobs (Home 2.2 U4b/c): text recognition for a file attached to the Home that is never
// saved to Archivos. Same worker, same queue lock, same policy and limits as permanent jobs; separate tables
// (runly_content.temp_job / temp_page) so nothing here can reach Archivos, the permanent search or another person.
// Isolation: every read and write is keyed by company + owner + work session. Originals live in Storage only while the job
// runs and are removed when it ends; expired rows and their objects are swept (no orphans, also after a crash).
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { ENGINE_VERSION, isImageFile, processingAllowed, withinSchedule } from './policy.js';

export const TEMP = Object.freeze({
  bucket: 'runly-files', ttlMinutes: 45, uploadMinutes: 10, maxBytes: 10 * 1024 * 1024,
  perUser: 3, perCompany: 10, keptPerUser: 8, // active jobs per person / company, rows kept per person
});
const TERMINAL = ['done', 'partial', 'empty', 'failed', 'cancelled', 'unsupported'];
const hash = (value) => createHash('sha256').update(value).digest('hex');

// What the file really is, from its first bytes (the name and the browser's type are not trusted). null: not supported here.
export function detectMime(buffer) {
  const head = buffer.subarray(0, 16);
  const is = (...bytes) => bytes.every((b, i) => head[i] === b);
  const ascii = (a, b) => head.toString('latin1', a, b);
  if (is(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (is(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (/^ftyp(heic|heix|hevc|heim|heis|hevm|hevs|mif1|msf1)/.test(ascii(4, 12))) return 'image/heic';
  if (ascii(4, 12) === 'ftypavif') return 'image/avif';
  if (is(0x49, 0x49, 0x2a, 0x00) || is(0x4d, 0x4d, 0x00, 0x2a)) return 'image/tiff';
  if (buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) return 'application/pdf';
  return null;
}

export class TempJobError extends Error {
  constructor(message, status = 400, code = null) { super(message); this.status = status; this.code = code; }
}

export function createTempJobs({ prisma, supabaseAdmin, effective, storedStream, indexText, retries = 3 }) {
  const remove = (bucket, key) => (key ? supabaseAdmin.storage.from(bucket).remove([key]).then(({ error }) => !error, () => false) : Promise.resolve(true));

  // Rows that expired (or were left half-created) and the originals of finished rows: object first, row after, so a failed
  // removal is retried by the next sweep instead of leaving an object nobody knows about.
  async function sweep(db = prisma) {
    const rows = await db.$queryRaw`SELECT id,bucket,object_key FROM runly_content.temp_job
      WHERE expires_at<now() OR (object_key IS NOT NULL AND state IN ('done','partial','empty','failed','cancelled','unsupported'))
      ORDER BY expires_at LIMIT 25`;
    for (const row of rows) {
      if (!(await remove(row.bucket, row.object_key))) continue;
      await db.$executeRaw`DELETE FROM runly_content.temp_job WHERE id=${row.id}::uuid AND expires_at<now()`;
      await db.$executeRaw`UPDATE runly_content.temp_job SET object_key=NULL WHERE id=${row.id}::uuid`;
    }
    return rows.length;
  }

  const view = (row, pages = null) => ({
    id: row.id, name: row.name, state: row.state, progress: row.progress, totalUnits: row.total_units, completedUnits: row.completed_units,
    errorCode: row.error_code, errorDetail: row.error_detail ?? null, expiresAt: row.expires_at, mimeType: row.mime_type, sizeBytes: row.size_bytes,
    ...(pages ? { pages } : {}),
  });

  // ctx: { companyId, profileId }. sessionId: chosen by the browser tab; a different tab or login never sees the job.
  async function own(db, id, ctx, sessionId) {
    const [row] = await db.$queryRaw`SELECT * FROM runly_content.temp_job WHERE id=${id}::uuid AND company_id=${ctx.companyId}::uuid
      AND owner_id=${ctx.profileId}::uuid AND session_id=${sessionId} AND expires_at>now()`;
    if (!row) throw new TempJobError('El archivo ya no está disponible. Vuelve a adjuntarlo.', 404);
    return row;
  }

  async function create(ctx, sessionId, { buffer, name }) {
    if (!ctx.companyId || !ctx.profileId) throw new TempJobError('Inicia sesión en una empresa.', 403);
    const p = await effective(ctx.companyId);
    if (p.profile === 'OFF') throw new TempJobError('El reconocimiento de texto no está activado en esta instalación. Pide a un administrador que lo active en Configuración > Archivos y OCR.', 409, 'OCR_DISABLED');
    if (p.paused) throw new TempJobError('El reconocimiento de texto está en pausa.', 409, 'OCR_PAUSED');
    if (!p.schedules.every((s) => withinSchedule(s))) throw new TempJobError('El reconocimiento de texto solo funciona dentro de su horario configurado.', 409, 'OCR_SCHEDULE');
    const mimeType = detectMime(buffer);
    if (!mimeType) throw new TempJobError('Solo se reconoce el texto de imágenes (JPG, PNG, WebP, HEIC) y PDF.', 415);
    if (!processingAllowed(p, { mimeType, originalName: name }, true)) throw new TempJobError('La política de la empresa no permite reconocer este tipo de archivo.', 409, 'OCR_POLICY');
    if (!buffer.length || buffer.length > Math.min(TEMP.maxBytes, p.maxFileBytes)) throw new TempJobError('El archivo supera el tamaño permitido para reconocimiento.', 413);
    await sweep();
    const [{ mine, company, kept }] = await prisma.$queryRaw`SELECT
      count(*) FILTER (WHERE owner_id=${ctx.profileId}::uuid AND state IN ('uploading','pending','processing'))::int AS mine,
      count(*) FILTER (WHERE state IN ('uploading','pending','processing'))::int AS company,
      count(*) FILTER (WHERE owner_id=${ctx.profileId}::uuid)::int AS kept
      FROM runly_content.temp_job WHERE company_id=${ctx.companyId}::uuid AND expires_at>now()`;
    if (mine >= TEMP.perUser || kept >= TEMP.keptPerUser) throw new TempJobError('Tienes varios archivos en proceso. Espera a que terminen o descarta alguno.', 429);
    if (company >= TEMP.perCompany) throw new TempJobError('Hay demasiados archivos en proceso en tu empresa. Inténtalo en unos minutos.', 429);
    const objectKey = `tmp/${ctx.companyId}/${ctx.profileId}/${randomUUID()}`;
    // The row exists before the object: a crash in between leaves a row the sweep removes, never an unknown object.
    const [row] = await prisma.$queryRaw`INSERT INTO runly_content.temp_job(company_id,owner_id,session_id,name,mime_type,size_bytes,bucket,object_key,quality,state,expires_at)
      VALUES (${ctx.companyId}::uuid,${ctx.profileId}::uuid,${sessionId},${String(name).slice(0, 200)},${mimeType},${buffer.length},${TEMP.bucket},${objectKey},${p.quality},'uploading',
        now()+make_interval(mins=>${TEMP.uploadMinutes})) RETURNING *`;
    const { error } = await supabaseAdmin.storage.from(TEMP.bucket).upload(objectKey, buffer, { contentType: mimeType, upsert: false });
    if (error) { await prisma.$executeRaw`DELETE FROM runly_content.temp_job WHERE id=${row.id}::uuid`; await remove(TEMP.bucket, objectKey); throw new TempJobError('No se pudo preparar el archivo para reconocimiento.', 503); }
    const [ready] = await prisma.$queryRaw`UPDATE runly_content.temp_job SET state='pending',updated_at=now(),expires_at=now()+make_interval(mins=>${TEMP.ttlMinutes}) WHERE id=${row.id}::uuid AND state='uploading' RETURNING *`;
    if (!ready) { await remove(TEMP.bucket, objectKey); throw new TempJobError('El archivo se canceló antes de empezar.', 409); }
    return view(ready);
  }

  async function status(ctx, sessionId, id, { unit = null, includeGeometry = false } = {}) {
    const row = await own(prisma, id, ctx, sessionId);
    if (!TERMINAL.includes(row.state)) return view(row);
    const pages = await prisma.$queryRaw`SELECT unit,source,reference,text,confidence,codes,
      CASE WHEN ${includeGeometry} AND unit=${unit}::int THEN words ELSE '[]'::jsonb END AS words,
      CASE WHEN ${includeGeometry} AND unit=${unit}::int THEN engine ELSE '{}'::jsonb END AS engine
      FROM runly_content.temp_page WHERE job_id=${id}::uuid ORDER BY unit`;
    return view(row, pages.map((pg) => ({ unit: pg.unit, source: pg.source, reference: pg.reference, text: pg.text,
      confidence: pg.confidence, ...(includeGeometry ? { words: pg.words, engine: pg.engine } : {}),
      codes: includeGeometry ? pg.codes : (pg.codes ?? []).map((c) => ({ value: c.value, format: c.format })) })));
  }

  async function cancel(ctx, sessionId, id) {
    await own(prisma, id, ctx, sessionId);
    await prisma.$executeRaw`UPDATE runly_content.temp_job SET state='cancelled',lease_hash=NULL,lease_until=NULL,updated_at=now()
      WHERE id=${id}::uuid AND state IN ('uploading','pending','processing')`;
    await sweep();
    return { ok: true };
  }

  // Discard now (the person closed it, logged out or switched company): row, pages and original.
  async function discard(ctx, sessionId, id = null) {
    const rows = await prisma.$queryRaw`SELECT id,bucket,object_key FROM runly_content.temp_job WHERE company_id=${ctx.companyId}::uuid
      AND owner_id=${ctx.profileId}::uuid AND session_id=${sessionId} AND (${id}::uuid IS NULL OR id=${id}::uuid)`;
    for (const row of rows) {
      if (await remove(row.bucket, row.object_key)) await prisma.$executeRaw`DELETE FROM runly_content.temp_job WHERE id=${row.id}::uuid`;
      else await prisma.$executeRaw`UPDATE runly_content.temp_job SET state=CASE WHEN state IN ('uploading','pending','processing') THEN 'cancelled' ELSE state END,expires_at=now()-interval '1 second' WHERE id=${row.id}::uuid`;
    }
    return { removed: rows.length };
  }

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const isTemp = async (id) => UUID.test(String(id)) && (await prisma.$queryRaw`SELECT 1 AS x FROM runly_content.temp_job WHERE id=${id}::uuid`).length > 0;

  // --- worker side ---
  let lastWasTemp = false;
  // Called inside the claim transaction (queue lock held). Interactive jobs go before historical indexing, but never take more
  // than half of the worker slots, and with a single slot they alternate with the permanent queue, so neither starves.
  async function claim(db, { workerId, worker, global, pendingPermanent }) {
    await db.$executeRaw`UPDATE runly_content.temp_job SET state=CASE WHEN attempts>=${retries} THEN 'failed' ELSE 'pending' END,lease_hash=NULL,lease_until=NULL,
      error_code='LEASE_EXPIRED',available_at=now()+interval '15 seconds',updated_at=now() WHERE state='processing' AND lease_until<now()`;
    const [{ n }] = await db.$queryRaw`SELECT count(*)::int AS n FROM runly_content.temp_job WHERE state='processing'`;
    if (n >= Math.max(1, Math.floor(global.concurrency / 2))) return null;
    if (global.concurrency === 1 && lastWasTemp && pendingPermanent) { lastWasTemp = false; return null; }
    const jobs = await db.$queryRaw`SELECT * FROM runly_content.temp_job WHERE state='pending' AND available_at<=now() AND expires_at>now()
      ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED`;
    for (const job of jobs) {
      const p = await effective(job.company_id, db);
      const file = { mimeType: job.mime_type, originalName: job.name };
      if (p.profile === 'OFF' || p.paused || !p.schedules.every((s) => withinSchedule(s))) continue;
      if (!processingAllowed(p, file, true)) { await db.$executeRaw`UPDATE runly_content.temp_job SET state='unsupported',error_code='POLICY',updated_at=now() WHERE id=${job.id}::uuid`; continue; }
      const minimumMiB = isImageFile(file) ? (job.quality === 'accurate' ? 704 : job.quality === 'fast' ? 512 : 640) : 128;
      const memoryMiB = Math.min(p.memoryMiB, Math.floor((worker.capabilities.memoryLimit ?? 0) * 0.85 / 1048576));
      if (memoryMiB < minimumMiB) { await db.$executeRaw`UPDATE runly_content.temp_job SET state='failed',error_code='RESOURCES',updated_at=now() WHERE id=${job.id}::uuid`; continue; }
      const [active] = await db.$queryRaw`SELECT ((SELECT count(*) FROM runly_content.job WHERE company_id=${job.company_id}::uuid AND state='processing')
        + (SELECT count(*) FROM runly_content.temp_job WHERE company_id=${job.company_id}::uuid AND state='processing'))::int AS n`;
      if (active.n >= p.concurrency) continue;
      const [usage] = await db.$queryRaw`SELECT ((SELECT coalesce(sum(elapsed_ms),0) FROM runly_content.attempt WHERE company_id=${job.company_id}::uuid AND started_at>=date_trunc('day',now() AT TIME ZONE ${p.schedule.timeZone}) AT TIME ZONE ${p.schedule.timeZone})
        + (SELECT coalesce(sum(elapsed_ms),0) FROM runly_content.temp_job WHERE company_id=${job.company_id}::uuid AND created_at>=date_trunc('day',now() AT TIME ZONE ${p.schedule.timeZone}) AT TIME ZONE ${p.schedule.timeZone}))::float AS ms`;
      if (usage.ms >= p.dailyProcessingSeconds * 1000) continue;
      const lease = randomBytes(32).toString('hex');
      const snapshot = { ...p, memoryMiB, threads: Math.min(p.threads, Math.max(1, Math.ceil(worker.capabilities.cpuLimit ?? 1))), quality: job.quality, allowOcr: p.manualOcr };
      await db.$executeRaw`UPDATE runly_content.temp_job SET state='processing',attempts=attempts+1,worker_id=${workerId},policy_snapshot=${JSON.stringify(snapshot)}::jsonb,
        started_at=now(),lease_hash=${hash(lease)},lease_until=now()+interval '90 seconds',updated_at=now() WHERE id=${job.id}::uuid`;
      lastWasTemp = true;
      return { id: job.id, lease, name: job.name, mimeType: job.mime_type, sizeBytes: job.size_bytes, policy: snapshot, resumeUnits: [], engine: ENGINE_VERSION, preview: false };
    }
    return null;
  }
  const markPermanentClaim = () => { lastWasTemp = false; };

  async function leased(db, id, lease) {
    if (typeof lease !== 'string' || lease.length !== 64) throw new TempJobError('Lease inválido.', 409);
    const [job] = await db.$queryRaw`SELECT * FROM runly_content.temp_job WHERE id=${id}::uuid AND lease_hash=${hash(lease)} AND state='processing'
      AND lease_until>now() AND expires_at>now() AND object_key IS NOT NULL FOR UPDATE`;
    if (!job) throw new TempJobError('El trabajo ya no está autorizado.', 409);
    const p = await effective(job.company_id, db);
    if (p.profile === 'OFF' || p.paused) throw new TempJobError('Procesamiento detenido.', 409);
    return { job, p };
  }
  async function download(id, lease) {
    const { job, p } = await prisma.$transaction((db) => leased(db, id, lease));
    return storedStream(job.bucket, job.object_key, job.size_bytes, Math.min(p.maxFileBytes, TEMP.maxBytes));
  }
  async function renew(id, lease, progress) {
    return prisma.$transaction(async (db) => {
      await leased(db, id, lease);
      await db.$executeRaw`UPDATE runly_content.temp_job SET lease_until=now()+interval '90 seconds',progress=GREATEST(progress,${progress}),updated_at=now() WHERE id=${id}::uuid`;
      return { ok: true };
    });
  }
  async function savePage(db, id, page, p, totalUnits = null) {
    if (page.unit > p.maxPages || (totalUnits && totalUnits > p.maxPages)) throw new TempJobError('Demasiadas páginas.');
    const [existing] = await db.$queryRaw`SELECT coalesce(sum(length(text)),0)::int AS chars FROM runly_content.temp_page WHERE job_id=${id}::uuid AND unit<>${page.unit}`;
    if (existing.chars + indexText(page).length > 1000000) throw new TempJobError('Resultado excesivo.');
    await db.$executeRaw`INSERT INTO runly_content.temp_page(job_id,unit,source,reference,text,words,codes,confidence,engine)
      VALUES (${id}::uuid,${page.unit},${page.source},${page.reference},${page.text},${JSON.stringify(page.words)}::jsonb,${JSON.stringify(page.codes)}::jsonb,${page.confidence},${JSON.stringify(page.engine)}::jsonb)
      ON CONFLICT(job_id,unit) DO UPDATE SET source=EXCLUDED.source,reference=EXCLUDED.reference,text=EXCLUDED.text,words=EXCLUDED.words,codes=EXCLUDED.codes,confidence=EXCLUDED.confidence,engine=EXCLUDED.engine`;
    await db.$executeRaw`UPDATE runly_content.temp_job SET completed_units=(SELECT count(*) FROM runly_content.temp_page WHERE job_id=${id}::uuid),
      total_units=coalesce(${totalUnits}::int,total_units),updated_at=now() WHERE id=${id}::uuid`;
  }
  async function checkpoint(id, lease, { page, totalUnits }) {
    return prisma.$transaction(async (db) => {
      const { p } = await leased(db, id, lease);
      await savePage(db, id, page, p, totalUnits);
      await db.$executeRaw`UPDATE runly_content.temp_job SET lease_until=now()+interval '90 seconds',
        progress=CASE WHEN total_units>0 THEN least(99,completed_units*100/total_units) ELSE progress END WHERE id=${id}::uuid`;
      return { saved: page.unit };
    });
  }
  async function complete(id, lease, result) {
    const out = await prisma.$transaction(async (db) => {
      const { job, p } = await leased(db, id, lease);
      if (result.pages.length > p.maxPages) throw new TempJobError('Demasiadas páginas.');
      for (const page of result.pages) await savePage(db, id, page, p);
      const [saved] = await db.$queryRaw`SELECT count(*)::int AS units,coalesce(bool_or(length(trim(text))>0 OR jsonb_array_length(codes)>0),false) AS "hasText" FROM runly_content.temp_page WHERE job_id=${id}::uuid`;
      const retry = result.errorCode && job.attempts < p.retries && !['UNSUPPORTED', 'LIMIT'].includes(result.errorCode);
      const state = retry ? 'pending' : result.errorCode === 'UNSUPPORTED' && !saved.units ? 'unsupported'
        : result.errorCode && !saved.units ? 'failed' : result.partial || result.errorCode ? 'partial' : saved.hasText ? 'done' : 'empty';
      const detail = result.errorCode ? JSON.stringify(result.errorDetail ?? {}) : null;
      await db.$executeRaw`UPDATE runly_content.temp_job SET state=${state},progress=CASE WHEN ${Boolean(retry)} THEN progress ELSE 100 END,error_code=${result.errorCode ?? null},
        error_detail=${detail}::jsonb,media=coalesce(${result.media ? JSON.stringify(result.media) : null}::jsonb,media),
        elapsed_ms=elapsed_ms+least(${p.timeoutSeconds * 1000},greatest(0,extract(epoch FROM (now()-started_at))*1000))::int,
        finished_at=CASE WHEN ${Boolean(retry)} THEN NULL ELSE now() END,lease_hash=NULL,lease_until=NULL,
        available_at=now()+make_interval(secs=>${Math.min(300, 15 * 2 ** job.attempts)}),updated_at=now() WHERE id=${id}::uuid`;
      return { state };
    }, { timeout: 15000 });
    if (TERMINAL.includes(out.state)) await sweep();
    return out;
  }

  return { create, status, cancel, discard, sweep, isTemp, claim, markPermanentClaim, download, renew, checkpoint, complete };
}
