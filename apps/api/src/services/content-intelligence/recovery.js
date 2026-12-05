import { Prisma } from '@prisma/client';

// Recovery of files the previous decoders could not read (runly-media-1). Only failures that a decoder change can fix are
// selected: valid published results are never requeued, and a file that stays incompatible under the same capability is not
// selected again (no retry loops).
export const MEDIA_CAUSES = ['FORMAT_DISABLED', 'FORMAT_UNKNOWN', 'DECODER_UNAVAILABLE', 'CODEC_UNSUPPORTED', 'CORRUPT', 'MIME_MISMATCH',
  'DIMENSIONS', 'MEMORY', 'TIMEOUT', 'ENCRYPTED', 'POLICY'];
const VERSION_CAUSES = ['FORMAT_UNKNOWN', 'CODEC_UNSUPPORTED', 'CORRUPT', 'MIME_MISMATCH'];
const CAPABILITY_CAUSES = ['FORMAT_DISABLED', 'DECODER_UNAVAILABLE'];
const IMAGE_NAME_SQL = String.raw`\.(jpe?g|png|webp|gif|bmp|tiff?|heic|heif|avif)$`;
export const FORMAT_NAMES = { jpeg: String.raw`\.jpe?g$`, png: String.raw`\.png$`, webp: String.raw`\.webp$`, gif: String.raw`\.gif$`,
  bmp: String.raw`\.bmp$`, tiff: String.raw`\.tiff?$`, heic: String.raw`\.hei[cf]$`, heif: String.raw`\.hei[cf]$`, avif: String.raw`\.avif$` };

// media = the worker's reported capability ({ version, formats }). Without it nothing is "recoverable" yet.
function candidates(companyId, filters, media, { cursor = null, limit = null, count = false } = {}) {
  const version = media?.version ?? null;
  const formats = media?.formats ?? [];
  const format = filters.format ?? null;
  const previous = filters.previousState ?? null; // never | unsupported | failed
  const select = count ? Prisma.sql`SELECT 1` : Prisma.sql`SELECT f.id`;
  return Prisma.sql`${select} FROM file_asset f
    LEFT JOIN runly_content.job j ON j.file_id=f.id AND j.revision=f.content_revision AND j.object_key=f.object_key
    WHERE f.entity_id=${companyId}::uuid AND f.enabled AND ${version}::text IS NOT NULL
      AND (${cursor}::uuid IS NULL OR f.id>${cursor}::uuid)
      AND (${filters.folderId ?? null}::uuid IS NULL OR f.folder_id=${filters.folderId ?? null}::uuid)
      AND (${filters.mime ?? null}::text IS NULL OR f.mime_type LIKE ${(filters.mime ?? '') + '%'})
      AND f.created_at>=coalesce(${filters.fromDate ?? null}::timestamp,'-infinity'::timestamp)
      AND f.created_at<=coalesce(${filters.toDate ?? null}::timestamp,'infinity'::timestamp)
      AND ((f.mime_type LIKE 'image/%' AND f.mime_type<>'image/svg+xml')
        OR (coalesce(f.mime_type,'') IN ('','application/octet-stream','binary/octet-stream') AND lower(f.original_name) ~ ${IMAGE_NAME_SQL}))
      AND (${format}::text IS NULL OR j.media->>'format'=${format} OR j.error_detail->>'format'=${format}
        OR ((j.id IS NULL OR (j.media IS NULL AND j.error_detail IS NULL)) AND lower(f.original_name) ~ ${FORMAT_NAMES[format] ?? '$^'}))
      AND (${filters.engineVersion ?? null}::text IS NULL OR j.published_engine->>'version'=${filters.engineVersion ?? null})
      AND (${filters.mediaVersion ?? null}::text IS NULL OR coalesce(j.media->>'version',j.error_detail->>'mediaVersion','legacy')=${filters.mediaVersion ?? null})
      AND (
        (j.id IS NULL AND ${previous}::text IS DISTINCT FROM 'unsupported' AND ${previous}::text IS DISTINCT FROM 'failed')
        OR (j.state IN ('unsupported','failed') AND ${previous}::text IS DISTINCT FROM 'never'
          AND (${previous}::text IS NULL OR j.state=${previous})
          AND j.published_at IS NULL AND coalesce(j.error_code,'')<>'POLICY' AND (
            -- Results from before structured causes: images rejected by the old decoders, retried once.
            (j.error_detail IS NULL AND j.error_code IN ('UNSUPPORTED','PARSER'))
            OR (j.error_detail->>'cause'=ANY(${VERSION_CAUSES}::text[]) AND j.error_detail->>'mediaVersion' IS DISTINCT FROM ${version})
            OR (j.error_detail->>'cause'=ANY(${CAPABILITY_CAUSES}::text[]) AND j.error_detail->>'format'=ANY(${formats}::text[]))
          ))
      )
    ${count ? Prisma.empty : Prisma.sql`ORDER BY f.id LIMIT ${limit}`}`;
}

export async function recoverableFiles(db, companyId, filters, media, cursor, limit) {
  const rows = await db.$queryRaw(candidates(companyId, filters, media, { cursor, limit }));
  return rows.map(row => row.id);
}

export async function recoverableCount(db, companyId, filters, media, cursor = null, cap = 50000) {
  const [row] = await db.$queryRaw`SELECT count(*)::int AS n FROM (${candidates(companyId, filters, media, { cursor, count: true })} LIMIT ${cap + 1}) s`;
  return { count: Math.min(row.n, cap), capped: row.n > cap };
}

// What the current (or last) recovery traversal achieved, from the jobs it requeued.
export async function recoveryOutcome(db, companyId, since) {
  if (!since) return null;
  const rows = await db.$queryRaw`SELECT state,count(*)::int AS n FROM runly_content.job
    WHERE company_id=${companyId}::uuid AND recovered_from IS NOT NULL AND updated_at>=${since}::timestamptz GROUP BY state`;
  const by = Object.fromEntries(rows.map(row => [row.state, row.n]));
  return { pending: (by.pending ?? 0) + (by.processing ?? 0), recovered: (by.done ?? 0) + (by.partial ?? 0), empty: by.empty ?? 0,
    failed: by.failed ?? 0, stillUnsupported: by.unsupported ?? 0, cancelled: by.cancelled ?? 0 };
}
