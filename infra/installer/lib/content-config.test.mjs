import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { configureContent } from './content-config.mjs';
import { parseOfficeEnv } from './office-config.mjs';
import { preserveEnvAssignments } from './env-compat.mjs';
import { installRelease } from '../update-installer.mjs';

async function fixture(t, mode) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'runly-ocr-install-'));
  t.after(async () => {
    assert.equal(path.dirname(root), os.tmpdir());
    await fs.rm(root, { recursive: true, force: true });
  });
  const envFile = path.join(root, `.env.${mode}`), composeEnvFile = path.join(root, '.env');
  await fs.writeFile(envFile, 'DATABASE_URL=postgres://fixture.invalid/db\nCUSTOM=preserved\n');
  return { root, envFile, composeEnvFile };
}

for (const mode of ['local', 'external']) {
  test(`${mode}: opt-in generates a private token once, updates preserve it and the resource selection`, async t => {
    const files = await fixture(t, mode);
    const configured = await configureContent({ ...files, environment: { RUNLY_CONTENT_MODE: 'local' } });
    assert.equal(configured.enabled, true);
    const first = parseOfficeEnv(await fs.readFile(files.envFile, 'utf8'));
    assert.equal(first.RUNLY_CONTENT_WORKER_TOKEN.length, 64);
    assert.equal(first.RUNLY_CONTENT_CPUS, '1');
    assert.equal(first.RUNLY_CONTENT_MEMORY, '1g');
    assert.equal(first.RUNLY_CONTENT_HEIC, 'on');
    assert.equal(first.RUNLY_CONTENT_HEIC_POLICY, '2');
    assert.equal(first.RUNLY_CONTENT_OCR_BACKEND, 'onnx');
    assert.equal(first.SUPABASE_IMAGE_TRANSFORMS, 'off');
    assert.equal(first.CUSTOM, 'preserved');
    if (process.platform !== 'win32') assert.equal((await fs.stat(files.envFile)).mode & 0o777, 0o600);
    // The local setup regenerates known keys, retaining optional assignments this way.
    await fs.writeFile(files.envFile, preserveEnvAssignments('DATABASE_URL=postgres://fixture.invalid/db\n', await fs.readFile(files.envFile, 'utf8')));
    await fs.writeFile(files.composeEnvFile, '# regenerated\n');
    const next = await configureContent({ ...files, environment: {} });
    assert.equal(next.enabled, true);
    assert.deepEqual(parseOfficeEnv(await fs.readFile(files.envFile, 'utf8')), first);
    assert.equal(parseOfficeEnv(await fs.readFile(files.composeEnvFile, 'utf8')).RUNLY_CONTENT_WORKER_TOKEN, first.RUNLY_CONTENT_WORKER_TOKEN);
  });

  test(`${mode}: old Installer payload upgrades with OCR overlay and preserves private config`, async t => {
    const files = await fixture(t, mode);
    const gitFile = file => {
      const result = spawnSync('git', ['show', `a36c993be:infra/installer/${file}`], { encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return Buffer.from(result.stdout.replaceAll('\r\n', '\n'));
    };
    const previous = JSON.parse(gitFile('installer-release.json'));
    const ref = 'a'.repeat(40);
    await installRelease({ root: files.root, mode, ref, manifest: previous, readSource: gitFile });
    await configureContent({ ...files, environment: { RUNLY_CONTENT_MODE: 'local' } });
    const before = await fs.readFile(files.envFile, 'utf8');
    const manifest = JSON.parse(await fs.readFile('infra/installer/installer-release.json', 'utf8'));
    await installRelease({ root: files.root, mode, ref: 'b'.repeat(40), manifest,
      readSource: async file => Buffer.from((await fs.readFile(`infra/installer/${file}`, 'utf8')).replaceAll('\r\n', '\n')) });
    assert.equal(await fs.readFile(files.envFile, 'utf8'), before);
    assert.ok((await fs.stat(path.join(files.root, 'docker-compose.content.yml'))).isFile());
    assert.ok((await fs.stat(path.join(files.root, 'lib/content-config.mjs'))).isFile());
  });
}

test('default is off; invalid tokens/config never reach a file', async t => {
  const files = await fixture(t, 'local');
  assert.equal((await configureContent({ ...files, environment: {} })).enabled, false);
  assert.equal(parseOfficeEnv(await fs.readFile(files.envFile, 'utf8')).RUNLY_CONTENT_WORKER_TOKEN, undefined);
  const before = await fs.readFile(files.envFile, 'utf8');
  for (const environment of [{ RUNLY_CONTENT_MODE: 'invalid' }, { RUNLY_CONTENT_MODE: 'local', RUNLY_CONTENT_WORKER_TOKEN: 'short' },
    { RUNLY_CONTENT_HEIC: 'yes' }, { RUNLY_CONTENT_OCR_BACKEND: 'remote' },
    { RUNLY_CONTENT_WORKER_IMAGE: 'injected\nSETTING=value' }]) {
    await assert.rejects(configureContent({ ...files, environment }));
    assert.equal(await fs.readFile(files.envFile, 'utf8'), before);
  }
});

for (const mode of ['local', 'external']) test(`${mode}: real Compose expansion isolates OCR and disables legacy transforms`, async t => {
  const files = await fixture(t, mode);
  await fs.copyFile(`infra/installer/.env.${mode}.example`, files.envFile);
  for (const file of ['docker-compose.yml', 'docker-compose.linux.yml', 'docker-compose.content.yml',
    ...(mode === 'local' ? ['supabase/docker-compose.supabase.yml'] : [])]) {
    await fs.mkdir(path.dirname(path.join(files.root, file)), { recursive: true });
    await fs.copyFile(`infra/installer/${file}`, path.join(files.root, file));
  }
  const environment = { ...process.env, RUNLY_CONTENT_MODE: 'local' };
  const content = await configureContent({ ...files, environment });
  const result = spawnSync('docker', ['compose', '--project-directory', files.root, '--env-file', files.composeEnvFile,
    '-f', path.join(files.root, 'docker-compose.yml'), '-f', path.join(files.root, 'docker-compose.linux.yml'),
    ...(mode === 'local' ? ['-f', path.join(files.root, 'supabase/docker-compose.supabase.yml')] : []),
    ...content.composeArgs, '--profile', mode, ...content.profiles, 'config', '--format', 'json'], { env: environment, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(result.stdout), worker = config.services['content-worker'];
  assert.deepEqual(Object.keys(worker.networks), ['content-private']);
  assert.equal(config.networks['content-private'].internal, true);
  assert.ok(config.services[`runly-api-${mode}`].networks['content-private']);
  assert.ok(!config.services[`runly-worker-${mode}`].networks?.['content-private']);
  assert.equal(worker.environment.RUNLY_CONTENT_WORKER_TOKEN, config.services[`runly-api-${mode}`].environment.RUNLY_CONTENT_WORKER_TOKEN);
  assert.equal(worker.cpus, 1);
  assert.equal(worker.environment.RUNLY_CONTENT_OCR_BACKEND, 'onnx');
  assert.equal(worker.environment.RUNLY_CONTENT_HEIC, 'on');
  assert.equal(Number(worker.mem_limit), 1073741824);
  assert.equal(worker.read_only, true);
  assert.deepEqual(worker.cap_drop, ['ALL']);
  assert.ok(!worker.ports?.length && !worker.volumes?.length);
  if (mode === 'local') {
    assert.equal(config.services['supabase-storage'].environment.ENABLE_IMAGE_TRANSFORMATION, 'false');
    assert.ok(!config.services['supabase-imgproxy']);
    assert.ok(!config.services['supabase-storage'].depends_on['supabase-imgproxy']);
  }
});

test('HEIC: an "off" imposed by the old lock migrates once; a later explicit off is kept across updates', async t => {
  const files = await fixture(t, 'local');
  await fs.appendFile(files.envFile, 'RUNLY_CONTENT_MODE=local\nRUNLY_CONTENT_HEIC=off\n');
  await configureContent({ ...files, environment: {} });
  let stored = parseOfficeEnv(await fs.readFile(files.envFile, 'utf8'));
  assert.equal(stored.RUNLY_CONTENT_HEIC, 'on');
  assert.equal(stored.RUNLY_CONTENT_HEIC_POLICY, '2');
  // The administrator turns it off afterwards (file edit or one-shot variable): every later update keeps it.
  await configureContent({ ...files, environment: { RUNLY_CONTENT_HEIC: 'off' } });
  await configureContent({ ...files, environment: {} });
  stored = parseOfficeEnv(await fs.readFile(files.envFile, 'utf8'));
  assert.equal(stored.RUNLY_CONTENT_HEIC, 'off');
  assert.equal(parseOfficeEnv(await fs.readFile(files.composeEnvFile, 'utf8')).RUNLY_CONTENT_HEIC, 'off');
});
