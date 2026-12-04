import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('all package workspace manifests are present before frozen installation in each Node image', () => {
  const manifests = readdirSync(join(root, 'packages'), { withFileTypes: true }).filter(entry => entry.isDirectory())
    .map(entry => `packages/${entry.name}/package.json`);
  for (const image of ['api', 'web', 'worker']) {
    const source = readFileSync(join(root, `infra/docker/${image}.Dockerfile`), 'utf8');
    const install = source.indexOf('pnpm install --frozen-lockfile');
    assert.notEqual(install, -1, `${image} must use frozen workspace installation`);
    const beforeInstall = source.slice(0, install);
    for (const manifest of manifests) assert.ok(beforeInstall.includes(`COPY ${manifest} ${manifest}`), `${image} is missing ${manifest} during workspace installation`);
  }
});

test('shared application contracts are copied into the web build and API/worker runtime stages', () => {
  for (const image of ['web', 'api', 'worker']) {
    const source = readFileSync(join(root, `infra/docker/${image}.Dockerfile`), 'utf8');
    const stages = source.split(/^FROM /m).slice(1);
    const consumer = image === 'web' ? stages.find(stage => /RUN pnpm --filter @runly\/desktop build:web/.test(stage)) : stages.at(-1);
    assert.match(consumer, /^COPY apps\/shared apps\/shared\s*$/m, `${image} must contain the shared imports it consumes`);
    if (image === 'web') assert.ok(consumer.indexOf('COPY apps/shared apps/shared') < consumer.indexOf('RUN pnpm --filter @runly/desktop build:web'));
  }
});

for (const changedPath of ['apps/shared/studio/document.js', 'patches/vendor.patch']) {
test(`a change to ${changedPath} selects API, worker and web without publishing`, () => {
  const directory = mkdtempSync(join(tmpdir(), 'runly-docker-shared-test-'));
  const git = args => execFileSync('git', args, { cwd: directory, encoding: 'utf8', windowsHide: true }).trim();
  try {
    mkdirSync(join(directory, 'infra/docker'), { recursive: true });
    mkdirSync(join(directory, 'apps/shared/studio'), { recursive: true });
    mkdirSync(join(directory, 'patches'), { recursive: true });
    writeFileSync(join(directory, 'infra/docker/build-push.mjs'), readFileSync(join(root, 'infra/docker/build-push.mjs')));
    // build-push also runs the installer-release check; this fixture has no installer files, and that check
    // has its own tests, so a neutral stand-in keeps this test about image selection only.
    mkdirSync(join(directory, 'scripts'), { recursive: true });
    writeFileSync(join(directory, 'scripts/generate-installer-release.mjs'), 'process.exit(0)\n');
    writeFileSync(join(directory, 'apps/shared/studio/document.js'), 'export const version = 1;\n');
    writeFileSync(join(directory, 'patches/vendor.patch'), 'baseline patch\n');
    writeFileSync(join(directory, '.gitignore'), 'infra/docker/.release-state.json\n');
    git(['init', '-b', 'main']);
    git(['add', '.']);
    git(['-c', 'user.name=Runly Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture baseline']);
    const sha = git(['rev-parse', 'HEAD']);
    const keys = ['api', 'worker', 'web', 'content-worker', 'transcriber', 'tts', 'dwg', 'backup'];
    writeFileSync(join(directory, 'infra/docker/.release-state.json'), JSON.stringify(Object.fromEntries(keys.map(key => [key, { sha }]))));
    writeFileSync(join(directory, changedPath), 'changed fixture\n');
    const output = execFileSync(process.execPath, ['infra/docker/build-push.mjs', '--dry-run'], { cwd: directory, encoding: 'utf8', windowsHide: true });
    assert.match(output, /\[dry-run\] Se publicarian: raulbellosom\/runlyerp:api-latest, raulbellosom\/runlyerp:worker-latest, raulbellosom\/runlyerp:web-latest\s*$/);
    for (const label of ['Content OCR', 'Transcriber', 'TTS', 'DWG', 'Backup']) assert.match(output, new RegExp(`skip\\s+${label}\\s+sin cambios`));
    assert.ok(!output.includes('$ docker'));
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('runly-docker-shared-test-'));
    rmSync(directory, { recursive: true, force: true });
  }
});
}
