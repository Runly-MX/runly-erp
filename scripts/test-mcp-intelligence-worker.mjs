import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Generated pixels and the existing offline worker; no network/model download.
export const workerAcceptance = String.raw`
import hashlib, json, resource, tempfile, time
from shutil import copyfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
from worker import extract
from pillow_heif import register_heif_opener
register_heif_opener()
policy = dict(quality='balanced', languages=['spa','eng'], allowOcr=True, digitalExtraction=True, imageOcr=True, pdfOcr=True, maxPixels=16000000, maxPages=5, maxFileBytes=10485760, timeoutSeconds=120)
image = Image.new('RGB', (1200,320), 'white')
draw = ImageDraw.Draw(image)
font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',54)
draw.text((40,40), 'SERIAL 000001-DEMO', font=font, fill='black')
draw.text((40,160), 'MODEL DEMO55', font=font, fill='black')
rows = []
with tempfile.TemporaryDirectory() as directory:
    for fmt, ext, mime in [('PNG','png','image/png'),('JPEG','jpg','image/jpeg'),('WEBP','webp','image/webp'),('TIFF','tiff','image/tiff'),('HEIF','heic','image/heic'),('AVIF','avif','image/avif'),('PDF','pdf','application/pdf')]:
        path = Path(directory) / ('label.' + ext)
        started = time.perf_counter()
        try:
            expected = 'ABC123XYZ' if fmt=='HEIF' else '000001-DEMO'
            if fmt=='HEIF': copyfile('/app/fixtures/label.heic', path)
            else: image.save(path, format=fmt)
            result = extract(path, mime, policy)
            pages = result['pages']
            text = '\n'.join(p['text'] for p in pages)
            words = sum(len(p.get('words',[])) for p in pages)
            geometry = all(p.get('engine',{}).get('canvas') and all(w['x']>=0 and w['y']>=0 and w['x']+w['width']<=p['engine']['canvas']['width']+.1 and w['y']+w['height']<=p['engine']['canvas']['height']+.1 for w in p.get('words',[])) for p in pages)
            rows.append(dict(format=fmt, bytes=path.stat().st_size, elapsedMs=round((time.perf_counter()-started)*1000), state='partial' if result.get('partial') else 'done', literalSerial=expected in text, words=words, geometryValid=geometry, pages=pages))
        except Exception as error:
            rows.append(dict(format=fmt,state='failed',errorType=type(error).__name__))
usage = resource.getrusage(resource.RUSAGE_SELF)
print(json.dumps(dict(scope='synthetic-offline-worker', workerSha256=hashlib.sha256(Path('/app/worker.py').read_bytes()).hexdigest(), peakRssKiB=usage.ru_maxrss, cpuSeconds=usage.ru_utime+usage.ru_stime, rows=rows)))
assert all(r['state']=='done' and r['literalSerial'] and r['words']>0 and r['geometryValid'] for r in rows), 'A format did not produce literal synthetic evidence; inspect the actual result'
`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const image = process.env.RUNLY_INTELLIGENCE_WORKER_IMAGE;
  if (!image) throw new Error('Set RUNLY_INTELLIGENCE_WORKER_IMAGE to an already installed worker image; no build/pull is allowed.');
  const name = `runly-intelligence-ocr-${process.pid}`;
  const command = args => spawnSync('docker', args, { encoding: 'utf8', windowsHide: true, timeout: 180000, maxBuffer: 4 * 1024 * 1024 });
  const inspected = command(['image', 'inspect', image]);
  if (inspected.status !== 0) throw new Error('Worker image is not available.');
  const commit = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 10000 }).stdout?.trim();
  if (!commit) throw new Error('Commit label unavailable.');
  try {
    const result = command(['run', '--pull=never', '--rm', '--name', name, '--network=none', '--read-only', '--memory=1g', '--cpus=1', '--pids-limit=128',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=134217728,mode=1777', '--log-opt', 'max-size=10m', '--log-opt', 'max-file=3',
      '--label', 'runly.project=mcp-intelligence', '--label', 'runly.session=codex-mcp2-foundation', '--label', 'runly.purpose=offline-ocr-acceptance',
      '--label', `runly.commit=${commit}`,
      '--label', `runly.expires=${new Date(Date.now()+3600000).toISOString()}`, '--mount', `type=bind,source=${resolve('apps/content-worker')},target=/app,readonly`,
      '--entrypoint', 'python3', image, '-c', workerAcceptance]);
    process.stdout.write(result.stdout ?? ''); process.stderr.write(result.stderr ?? ''); process.exitCode = result.status ?? 1;
  } finally {
    const existing = command(['container', 'inspect', name]);
    if (existing.error) throw existing.error;
    if (existing.status !== 0 && !/No such (object|container)/i.test(existing.stderr ?? '')) throw new Error(`Worker cleanup could not be verified: ${name}`);
    if (existing.status === 0) {
      const removed = command(['rm', '--force', name]);
      if (removed.status !== 0) throw new Error(`Worker cleanup failed: ${name}`);
      const absent = command(['container', 'inspect', name]);
      if (absent.error || absent.status === 0 || !/No such (object|container)/i.test(absent.stderr ?? '')) throw new Error(`Worker removal could not be verified: ${name}`);
    }
  }
}
