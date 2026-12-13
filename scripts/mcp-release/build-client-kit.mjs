import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { compileModule, archiveModule } from '../../packages/module-compiler/src/index.js';
import { universalDefinition } from '../../apps/api/src/mcp/__tests__/universal-module-definition.js';

const target = process.argv.find(a => a.startsWith('--out='))?.slice(6);
if (!target) throw new Error('Provide --out=<private-certification-directory>');
const directory = path.resolve(target);
await mkdir(directory, { recursive: true });
const bytes = await archiveModule(compileModule(structuredClone(universalDefinition)));
const filename = 'custom.universalcheck-1.0.0.zip';
const destination = path.join(directory, filename);
try { await writeFile(destination, bytes, { flag: 'wx' }); }
catch (error) { if (error.code !== 'EEXIST' || !(await readFile(destination)).equals(bytes)) throw error; }
await writeFile(path.join(directory, 'module-manifest.json'), JSON.stringify({ synthetic: true, name: filename,
  bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
  purpose: 'Client certification input, not an installed module or commercial certification result',
}, null, 2) + '\n');
console.log(`Prepared synthetic module archive (${bytes.length} bytes). No module installed or published.`);
