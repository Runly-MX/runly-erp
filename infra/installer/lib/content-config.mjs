import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { parseOfficeEnv } from './office-config.mjs';

const DEFAULTS = {
  RUNLY_CONTENT_MODE: 'off',
  RUNLY_CONTENT_WORKER_IMAGE: 'raulbellosom/runlyerp:content-worker-latest',
  RUNLY_CONTENT_CPUS: '1', RUNLY_CONTENT_MEMORY: '1g', RUNLY_CONTENT_HEIC: 'on',
  RUNLY_CONTENT_OCR_BACKEND: 'onnx',
};
// Marks a RUNLY_CONTENT_HEIC value written under the certified decoder policy (decode-only libheif 1.23.7 + libde265 1.1.3).
// Before it, the Installer accepted only "off": that value was imposed, never chosen, so it migrates once to "on".
const HEIC_POLICY = 'RUNLY_CONTENT_HEIC_POLICY', HEIC_POLICY_VERSION = '2';

// Update only our assignments; never replace the rest of the instance configuration.
function merge(text, values) {
  for (const [key, value] of Object.entries(values)) {
    const line = `${key}=${value}`;
    const pattern = new RegExp(`^${key}=.*$`, 'gm');
    text = pattern.test(text) ? text.replace(pattern, () => line) : `${text.trimEnd()}\n${line}\n`;
  }
  return text;
}

export async function configureContent({ envFile, composeEnvFile, environment = process.env }) {
  const text = await fs.readFile(envFile, 'utf8');
  const stored = parseOfficeEnv(text);
  const values = {};
  for (const [key, fallback] of Object.entries(DEFAULTS)) values[key] = environment[key] || stored[key] || fallback;
  if (!environment.RUNLY_CONTENT_HEIC && stored[HEIC_POLICY] !== HEIC_POLICY_VERSION && stored.RUNLY_CONTENT_HEIC === 'off') values.RUNLY_CONTENT_HEIC = 'on';
  values[HEIC_POLICY] = HEIC_POLICY_VERSION;
  if (!['off', 'local'].includes(values.RUNLY_CONTENT_MODE)) throw Error('RUNLY_CONTENT_MODE must be off or local');
  const enabled = values.RUNLY_CONTENT_MODE === 'local';
  const token = environment.RUNLY_CONTENT_WORKER_TOKEN || stored.RUNLY_CONTENT_WORKER_TOKEN;
  if (enabled || token) {
    values.RUNLY_CONTENT_WORKER_TOKEN = token || randomBytes(48).toString('base64url');
    if (!/^[A-Za-z0-9_+/=-]{32,}$/.test(values.RUNLY_CONTENT_WORKER_TOKEN)) throw Error('RUNLY_CONTENT_WORKER_TOKEN must contain at least 32 base64/base64url characters');
  }
  if (!/^(\d+(\.\d+)?)$/.test(values.RUNLY_CONTENT_CPUS) || Number(values.RUNLY_CONTENT_CPUS) <= 0) throw Error('Invalid RUNLY_CONTENT_CPUS');
  if (!/^\d+[mg]$/i.test(values.RUNLY_CONTENT_MEMORY)) throw Error('Invalid RUNLY_CONTENT_MEMORY');
  if (!['on', 'off'].includes(values.RUNLY_CONTENT_HEIC)) throw Error('RUNLY_CONTENT_HEIC must be on or off');
  if (!['onnx','tesseract'].includes(values.RUNLY_CONTENT_OCR_BACKEND)) throw Error('Invalid RUNLY_CONTENT_OCR_BACKEND');
  if (Object.values(values).some(value => /[\r\n$#\s]/.test(value))) throw Error('Invalid Content configuration');
  // P-1: original URLs in Runly, transformations disabled separately in managed Storage.
  values.SUPABASE_IMAGE_TRANSFORMS = 'off';
  for (const file of [envFile, composeEnvFile].filter(Boolean)) {
    const stat = await fs.lstat(file).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (stat?.isSymbolicLink()) throw Error('INSTALLER_SYMLINK_REFUSED');
    if (stat) await fs.chmod(file, 0o600);
    const previous = file === envFile ? text : await fs.readFile(file, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; return ''; });
    await fs.writeFile(file, merge(previous, values), { mode: 0o600 });
    await fs.chmod(file, 0o600);
  }
  // Compose's process environment takes precedence over .env, including on updates.
  Object.assign(environment, values);
  return { enabled, image: values.RUNLY_CONTENT_WORKER_IMAGE,
    composeArgs: enabled ? ['-f', path.join(path.dirname(envFile), 'docker-compose.content.yml')] : [],
    profiles: enabled ? ['--profile', 'content'] : [], services: enabled ? ['content-worker'] : [] };
}
