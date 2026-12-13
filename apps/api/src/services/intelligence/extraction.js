import { fork } from 'node:child_process';

let active = 0;
export async function extractIsolated(bytes, options = {}) {
  if (active >= 2) throw Object.assign(new Error('Analizador ocupado. Reintenta.'), { status: 429, code: 'resource_limit' });
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) throw Object.assign(new Error('Archivo excesivo.'), { status: 413 });
  active++;
  try {
    return await new Promise((resolve, reject) => {
      // Process isolation also contains native decoder failures on Windows.
      // No ERP secrets or NODE_OPTIONS are inherited by the parser.
      const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'PATH'].filter(k => process.env[k]).map(k => [k, process.env[k]]));
      const worker = fork(new URL('./extraction-worker.js', import.meta.url), { execArgv: ['--max-old-space-size=128'],
        env, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true });
      let response, timeout = false;
      const timer = setTimeout(() => { timeout = true; worker.kill(); }, 15000);
      worker.once('message', message => { response = message; });
      worker.once('error', () => { clearTimeout(timer); reject(Object.assign(new Error('Analizador sin recursos.'), { status: 422, code: 'extraction_resources' })); });
      worker.once('exit', code => {
        clearTimeout(timer);
        if (timeout || code || !response) reject(Object.assign(new Error('Analizador interrumpido o fuera de presupuesto.'), { status: 422, code: timeout ? 'extraction_timeout' : 'extraction_resources' }));
        else if (response.error) reject(Object.assign(new Error(response.error.message), response.error));
        else resolve(response.result);
      });
      worker.send({ bytes, options });
    });
  } finally { active--; }
}
