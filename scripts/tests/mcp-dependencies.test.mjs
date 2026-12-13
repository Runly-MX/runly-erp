import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';

const desktop = createRequire(new URL('../../apps/desktop/package.json', import.meta.url));
const fabric = createRequire(desktop.resolve('fabric/node'));
const canvas = createRequire(fabric.resolve('canvas'));
const installer = createRequire(canvas.resolve('@mapbox/node-pre-gyp'));
const tar = installer('tar');
test('Canvas installer retains tar stream extraction and strip semantics', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'runly-m05c-tar-'));
  try {
    await mkdir(join(directory, 'package'));
    await mkdir(join(directory, 'out'));
    await writeFile(join(directory, 'package', 'probe.txt'), 'synthetic');
    let entries = 0;
    await pipeline(tar.c({ cwd: directory }, ['package/probe.txt']), tar.extract({ cwd: join(directory, 'out'), strip: 1, onentry: () => entries++ }));
    assert.equal(await readFile(join(directory, 'out', 'probe.txt'), 'utf8'), 'synthetic');
    assert.equal(entries, 1);
  } finally {
    const absolute = await realpath(directory);
    assert.ok(absolute.startsWith(join(await realpath(tmpdir()), 'runly-m05c-tar-')));
    await rm(absolute, { recursive: true });
  }
});
