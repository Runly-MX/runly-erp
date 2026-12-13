// Load the two MI01-A routing sources from Git into memory. No checkout/worktree/temp tree or dependency copy.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
export const BASELINE_COMMIT = '5a8b88cf0';
export async function loadBaseline() {
  const load = async path => {
    const original = execFileSync('git', ['show', `${BASELINE_COMMIT}:${path}`], { encoding: 'utf8', maxBuffer: 256 * 1024 });
    const source = original.replace(/from (["'])(\.\.?\/[^"']+)\1/g, (_m, _q, name) => `from ${JSON.stringify(new URL(name, pathToFileURL(resolve(path))).href)}`);
    return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
  };
  return { ...(await load('apps/api/src/services/ai/ai-router.js')), ...(await load('apps/api/src/services/ai/ai-route-plan.js')) };
}
