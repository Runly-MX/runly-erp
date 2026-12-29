// Company logo and accent for the INSTALLED register. They travel with the receipt profile the register already downloads and
// keeps, so they also show without internet. The logo is re-encoded small: it only heads the screen, the ticket has its own.
import { deriveBrandVars } from '@runly/core/brand-colors';

const SIDE = 160;
const cache = new Map(); // logo file id + revision -> base64 png (a new logo is a new file)

export async function registerLogoPng(input) {
  const { default: sharp } = await import('sharp');
  const png = await sharp(input, { limitInputPixels: 50_000_000 }).rotate().trim().resize(SIDE, SIDE, { fit: 'inside' }).png({ palette: true }).toBuffer();
  return png.toString('base64');
}

export function registerAccent(hex) {
  const v = hex ? deriveBrandVars(hex, { strictContrast: true }) : null;
  return v && { fill: v['--brand-primary'], on: v['--brand-primary-foreground'], ink: v['--brand-primary-text'], dark: v['--brand-primary-on-dark'] };
}

/** null when it cannot be told now (no storage on an Edge, or it failed): the register then keeps the one it has. */
export async function registerBrand({ prisma, supabaseAdmin, companyId }) {
  if (!supabaseAdmin) return null;
  try {
    const [settings, branding] = await Promise.all([
      prisma.posSettings.findUnique({ where: { companyId }, select: { accentColor: true } }),
      prisma.brandingConfig.findUnique({ where: { companyId }, select: { logoFileId: true } }),
    ]);
    let logoPngBase64 = null;
    if (branding?.logoFileId) {
      const file = await prisma.fileAsset.findUnique({ where: { id: branding.logoFileId }, select: { id: true, bucket: true, objectKey: true, contentRevision: true } });
      if (file) {
        const key = `${file.id}:${file.contentRevision}`;
        if (!cache.has(key)) {
          const { data, error } = await supabaseAdmin.storage.from(file.bucket).download(file.objectKey);
          if (error || !data) throw error ?? new Error('logo unavailable');
          if (cache.size >= 200) cache.delete(cache.keys().next().value);
          cache.set(key, await registerLogoPng(Buffer.from(await data.arrayBuffer())));
        }
        logoPngBase64 = cache.get(key);
      }
    }
    return { accent: registerAccent(settings?.accentColor), logoPngBase64 };
  } catch (err) {
    console.warn('[pos] register brand unavailable:', err?.message);
    return null;
  }
}
