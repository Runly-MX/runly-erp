import { IMAGE_VARIANTS } from '../../lib/image-variants.js';

const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const TTL = 50 * 60 * 1000;
const factories = new WeakMap();

// Authenticated callers supply an already-authorized asset. No disk artifacts,
// original browser downloads or additional image-proxy service are needed.
export function createFilePreviews({ supabaseAdmin }) {
  if (supabaseAdmin && factories.has(supabaseAdmin)) return factories.get(supabaseAdmin);
  const cache = new Map();
  const pending = new Map();
  const queue = [];
  let retainedBytes = 0;
  let running = false;
  let sharpPromise;

  function remove(key) {
    retainedBytes -= cache.get(key)?.bytes ?? 0;
    cache.delete(key);
  }
  function rasterHeader(bytes, mime) {
    if (mime === 'image/jpeg') return bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
    if (mime === 'image/png') return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    if (mime === 'image/webp') return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    if (mime === 'image/gif') return /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6));
    return false;
  }
  async function encode(asset, preset) {
    if (asset.sizeBytes > MAX_SOURCE_BYTES) return null;
    const { data, error } = await supabaseAdmin.storage.from(asset.bucket).download(asset.objectKey);
    if (error || !data?.size || data.size > MAX_SOURCE_BYTES) return null;
    const bytes = Buffer.from(await data.arrayBuffer());
    if (!rasterHeader(bytes, asset.mimeType)) return null;
    sharpPromise ??= import('sharp').then(module => {
      // One bounded decode at a time, rather than consuming every host core.
      module.default.concurrency(1);
      return module.default;
    });
    const sharp = await sharpPromise;
    const image = sharp(bytes, { limitInputPixels: 16000000, failOn: 'warning', pages: 1 }).timeout({ seconds: 5 });
    if (preset === IMAGE_VARIANTS.content && (await image.metadata()).pages > 1) return null;
    const output = await image
      .rotate()
      .resize({ width: preset.width, height: preset.height, fit: preset.resize ?? 'inside', withoutEnlargement: true })
      .webp({ quality: preset.quality, effort: 1 })
      .toBuffer();
    if (output.length > 1024 * 1024) return null;
    return `data:image/webp;base64,${output.toString('base64')}`;
  }
  async function drain() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const { asset, preset, key, finish } = queue.shift();
        let url = null;
        try { url = await encode(asset, preset); } catch { /* Invalid images remain downloadable as originals. */ }
        if (url) {
          for (const [id, entry] of cache) if (Date.now() - entry.at >= TTL) remove(id);
          while (cache.size >= 512 || retainedBytes + url.length > MAX_CACHE_BYTES) remove(cache.keys().next().value);
          cache.set(key, { url, bytes: url.length, at: Date.now() });
          retainedBytes += url.length;
        }
        pending.delete(key);
        finish(url);
      }
    } finally { running = false; }
  }
  function resolve(asset, variant, identity) {
    const preset = IMAGE_VARIANTS[variant];
    if (!preset || !identity || !asset.entityId || !/^image\/(jpeg|png|webp|gif)$/.test(asset.mimeType)) return Promise.resolve(null);
    const key = JSON.stringify([identity, asset.entityId, asset.id, asset.bucket, asset.objectKey, asset.contentRevision, asset.checksum, variant]);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL) return Promise.resolve(hit.url);
    if (hit) remove(key);
    if (pending.has(key)) return pending.get(key);
    if (queue.length >= 64) return Promise.resolve(null);
    const promise = new Promise(finish => queue.push({ asset, preset, key, finish }));
    pending.set(key, promise);
    void drain();
    return promise;
  }
  const previews = { resolve };
  if (supabaseAdmin) factories.set(supabaseAdmin, previews);
  return previews;
}
