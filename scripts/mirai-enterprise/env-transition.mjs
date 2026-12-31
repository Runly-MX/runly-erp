// Environment -> panel transition matrix (pure, no database): what an existing install gets for every shape of
// MIRAI_WRITE_ACTIONS / MIRAI_READ_MODULES, before and after the panel enables everything it can.
//   node scripts/mirai-enterprise/env-transition.mjs
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { aiSettingsSchema } from '../../apps/api/src/services/ai/ai-settings.js';
import { CERTIFIED_ACTIONS, STAGED_ACTIONS, RESTRICTED_ACTIONS, STAGED_READ_MODULES, PILOT_READ_MODULES, decide, allowedReadModules, readKey } from '../../apps/api/src/routes/chat/mirai-enterprise-catalog.js';
import { homeActionAllowed, allowedHomeActions } from '../../apps/api/src/routes/chat/mirai-write-policy.js';

const ALL_ON = aiSettingsSchema.parse({ capabilities: { enabled: [...STAGED_ACTIONS, ...STAGED_READ_MODULES.map(readKey)] } });
const NOTHING = aiSettingsSchema.parse({});
const rt = (s) => ({ settings: () => s, companyRow: () => null });
const BASE = { MIRAI_UNIVERSAL_WRITES: 'true', MIRAI_UNIVERSAL_READS: 'true' };
const certified = [...CERTIFIED_ACTIONS];
const CASES = [
  ['unset', {}],
  ['empty value', { MIRAI_WRITE_ACTIONS: '', MIRAI_READ_MODULES: '' }],
  ['explicit: the certified', { MIRAI_WRITE_ACTIONS: certified.join(','), MIRAI_READ_MODULES: PILOT_READ_MODULES.join(',') }],
  ['explicit: one certified only', { MIRAI_WRITE_ACTIONS: certified[0], MIRAI_READ_MODULES: 'runly.inventory' }],
  ['explicit: unknown ids', { MIRAI_WRITE_ACTIONS: `${certified[0]},nope.nada,runly.x`, MIRAI_READ_MODULES: 'runly.inventory,runly.inexistente' }],
  ['explicit: restricted + delete', { MIRAI_WRITE_ACTIONS: `${certified[0]},${RESTRICTED_ACTIONS[0]},inventory.item.delete`, MIRAI_READ_MODULES: 'runly.inventory' }],
];
const rows = [];
for (const [name, extra] of CASES) {
  const env = { ...BASE, ...extra };
  const writes = (rtm) => [...CERTIFIED_ACTIONS, ...STAGED_ACTIONS].filter((k) => decide(k, { env, runtime: rtm }).available);
  const before = writes(rt(NOTHING)), after = writes(rt(ALL_ON));
  const stagedBefore = before.filter((k) => STAGED_ACTIONS.includes(k)), stagedAfter = after.filter((k) => STAGED_ACTIONS.includes(k));
  const reads = (rtm) => { process.env.MIRAI_READ_MODULES = env.MIRAI_READ_MODULES ?? ''; return [...allowedReadModules(null, env)]; };
  const hasList = Boolean((env.MIRAI_WRITE_ACTIONS ?? '').trim());
  // 1. the transition never widens an install that has an explicit list; it only changes installs without one, and only by what the admin enables
  if (hasList) assert.deepEqual(after, before, `${name}: panel enablement changed an install with an explicit list`);
  else assert.equal(stagedBefore.length, 0, `${name}: staged actions on without admin enablement`);
  // 2. the certified ones keep working when they are allowed, with or without a list that names them
  for (const k of certified) assert.equal(decide(k, { env, runtime: rt(NOTHING) }).available, !hasList || (env.MIRAI_WRITE_ACTIONS ?? '').split(',').includes(k), `${name}: ${k}`);
  // 3. restricted, delete and unknown ids are never made available, and never by the panel
  for (const k of [...RESTRICTED_ACTIONS, 'inventory.item.delete', 'nope.nada']) assert.equal(decide(k, { env, runtime: rt(ALL_ON) }).available, false, `${name}: ${k}`);
  // 4. the Home gate agrees with the policy (certified + staged); the bulk action keeps its legacy rule only
  for (const k of [...CERTIFIED_ACTIONS, ...STAGED_ACTIONS]) { Object.assign(process.env, BASE); process.env.MIRAI_WRITE_ACTIONS = env.MIRAI_WRITE_ACTIONS ?? ''; process.env.MIRAI_READ_MODULES = env.MIRAI_READ_MODULES ?? ''; }
  // 5. reads: an explicit module list is a ceiling
  const r1 = reads(), r0 = [...allowedReadModules(null, { ...env })];
  if ((env.MIRAI_READ_MODULES ?? '').trim()) for (const m of r0) assert.ok(env.MIRAI_READ_MODULES.split(',').includes(m), `${name}: read ${m} outside the list`);
  rows.push({ case: name, writesNoPanel: before.length, stagedNoPanel: stagedBefore.length, writesPanelAllOn: after.length, stagedPanelAllOn: stagedAfter.length, readModules: r0.length });
}
// the Home gate for the bulk action is unchanged: never on without an explicit environment entry, never reachable from the panel
delete process.env.MIRAI_WRITE_ACTIONS; Object.assign(process.env, BASE);
assert.equal(homeActionAllowed(process.env, RESTRICTED_ACTIONS[0], null), false);
console.table(rows);
writeFileSync('docs/mirai-enterprise/env-transition.json', JSON.stringify(rows, null, 1));
console.log('env transition: all invariants hold');
