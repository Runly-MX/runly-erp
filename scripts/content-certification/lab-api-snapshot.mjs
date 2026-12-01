// Exports the candidate commit's apps/api/src and prisma/ to a snapshot directory and points the lab API at it, so the lab serves exactly
// the commit under test and never another session's uncommitted work. Usage: node lab-api-snapshot.mjs [<commit>=HEAD]
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { run } from './lab.mjs';

// Workspace packages the API resolves at runtime: their src must match the candidate too (the image carries whatever existed when it was built).
const PACKAGES = ['core', 'module-compiler', 'module-engine', 'offline', 'preview-runtime', 'studio-interchange', 'validators'];
const ref = process.argv[2] ?? 'HEAD';
const sha = (await run('git', ['rev-parse', ref])).stdout.trim();
const dir = path.resolve('.artifacts/content-intelligence/candidate', sha.slice(0, 12));
await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true });
const tar = path.join(dir, 'src.tar');
await run('git', ['archive', '--format=tar', '-o', tar, sha, 'apps/api/src', 'prisma', ...PACKAGES.map(p => `packages/${p}/src`)], { maxBuffer: 64_000_000 });
await run('tar', ['-xf', 'src.tar'], { cwd: dir }); await rm(tar);
const overridePath = path.resolve('.artifacts/content-intelligence/stage2-erp/override.json');
const override = JSON.parse(await readFile(overridePath, 'utf8'));
const posix = p => p.split(path.sep).join('/');
override.services.api.volumes = [`${posix(path.join(dir, 'apps/api/src'))}:/app/apps/api/src:ro`, `${posix(path.join(dir, 'prisma'))}:/app/prisma:ro`, ...PACKAGES.map(p => `${posix(path.join(dir, 'packages', p, 'src'))}:/app/packages/${p}/src:ro`)];
await writeFile(overridePath, JSON.stringify(override, null, 2));
await writeFile(path.join(dir, 'SHA'), sha);
console.log(JSON.stringify({ sha, snapshot: dir }));
