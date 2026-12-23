// Originals a browser cannot render (HEIC/HEIF/TIFF, often stored as application/octet-stream by OneDrive or iOS
// "Files") are shown through their WebP display copy, made by Content Intelligence. Downloads keep the original.
export const needsDisplayCopy = (file) =>
  /^image\/(heic|heif|heic-sequence|heif-sequence|tiff)$/i.test(file?.mimeType ?? "") || /\.(heic|heif|tiff?)$/i.test(file?.originalName ?? "");

// Signed URLs of the current display copy of each asset that needs one: { [fileId]: url }. Missing copy = not listed.
export async function signDisplayCopies({ prisma, supabaseAdmin, assets, seconds = 3600 }) {
  const ids = assets.filter(needsDisplayCopy).map((a) => a.id);
  if (!ids.length) return {};
  const copies = await prisma.$queryRaw`SELECT d.file_id::text AS id, d.bucket, d.storage_key FROM runly_content.derivative d
    JOIN file_asset f ON f.id = d.file_id AND f.content_revision = d.revision AND f.object_key = d.object_key
    WHERE d.file_id = ANY(${ids}::uuid[]) AND d.kind = 'display-image' AND d.state = 'done' AND d.storage_key IS NOT NULL`.catch(() => []);
  const urls = {};
  await Promise.all(copies.map(async (copy) => {
    const { data } = await supabaseAdmin.storage.from(copy.bucket).createSignedUrl(copy.storage_key, seconds);
    if (data?.signedUrl) urls[copy.id] = data.signedUrl;
  }));
  return urls;
}
