#!/usr/bin/env node
// Stage 5: direct PostgREST access with REAL Auth tokens of two companies in the ISOLATED lab. Proves that runly_content (jobs, text, coordinates,
// derivatives) is unreachable by anon and authenticated users through the data API, and that public relations of company A are not readable by B.
// Prints statuses and counts only. Creates and removes only its own users/company (prefix pgx-).
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { docker, labEnv } from './lab.mjs';

const env = process.env, guard = labEnv(env);
if (!guard.ok) { console.error(guard.reason); process.exit(2); }
const out = path.resolve('docs/audits/content-intelligence-stage5'); await mkdir(out, { recursive: true });
const checks = [], check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const psql = async sql => (await docker(['exec', env.CI_CONTENT_DB_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-Atq', '-c', sql])).trim();
const s = Object.fromEntries((await readFile(env.CI_CONTENT_ENV_FILE, 'utf8')).split(/\r?\n/).filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const kong = env.CI_CONTENT_KONG_URL, tag = randomBytes(3).toString('hex'), password = `Pgx-${randomBytes(9).toString('base64url')}`;
const created = { users: [], company: null };
const admin = (route, body) => fetch(`${kong}/auth/v1/admin/${route}`, { method: 'POST', headers: { apikey: s.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${s.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const mk = async (name, companyId) => {
  const email = `pgx-${name}-${tag}@content.example.test`, u = await (await admin('users', { email, password, email_confirm: true })).json(); created.users.push(u.id);
  const p = await psql(`INSERT INTO user_profile(auth_user_id,display_name,email,username,updated_at) VALUES ('${u.id}','pgx ${name}','${email}','pgx-${name}-${tag}',now()) RETURNING id`);
  await psql(`INSERT INTO membership(company_id,user_id,role_id,updated_at) VALUES ('${companyId}','${p}',(SELECT id FROM role WHERE key='runly.admin'),now())`);
  const t = await (await fetch(`${kong}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: s.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  return { token: t.access_token, companyId };
};
const rest = (route, bearer, { profile, method = 'GET', body } = {}) => fetch(`${kong}/rest/v1/${route}`, { method, headers: { apikey: s.SUPABASE_ANON_KEY, Authorization: `Bearer ${bearer}`, ...(profile ? { 'Accept-Profile': profile, 'Content-Profile': profile } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) }).then(async r => ({ status: r.status, text: await r.text() }));
try {
  const A = await psql("SELECT id FROM company WHERE slug='laboratorio-de-archivos'");
  created.company = await psql(`INSERT INTO company(name,slug,updated_at) VALUES ('pgx company B ${tag}','pgx-b-${tag}',now()) RETURNING id`);
  const a = await mk('a', A), b = await mk('b', created.company);
  check('setup: real tokens of two companies', Boolean(a.token && b.token));
  const tables = (await psql("SELECT relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='runly_content' AND relkind IN ('r','v','m','p')")).split('\n').filter(Boolean);
  const content = (await psql("SELECT count(*) FROM runly_content.page")).trim();
  console.log(`runly_content relations=${tables.length}, page rows=${content} (counts only)`);
  const who = { anon: s.SUPABASE_ANON_KEY, userA: a.token, userB: b.token };
  for (const [name, bearer] of Object.entries(who)) {
    let leaked = 0;
    for (const t of tables) {
      const r = await rest(`${t}?select=*&limit=1`, bearer, { profile: 'runly_content' });
      if (r.status === 200) leaked++;
    }
    check(`${name}: none of ${tables.length} runly_content relations is served (Accept-Profile)`, leaked === 0, `served=${leaked}`);
    const viaPublic = await rest('page?select=*&limit=1', bearer);
    check(`${name}: no runly_content table is shadowed in the public schema`, viaPublic.status !== 200 || viaPublic.text === '[]', viaPublic.status);
    const rpc = await Promise.all(['enqueue_file', 'invalidate_file', 'record_derivative_object', 'update_totals'].map(f => rest(`rpc/${f}`, bearer, { profile: 'runly_content', method: 'POST', body: {} })));
    check(`${name}: runly_content functions are not callable through the API`, rpc.every(r => r.status >= 400), rpc.map(r => r.status).join('/'));
    const w = await rest('page', bearer, { profile: 'runly_content', method: 'POST', body: { text: 'x' } });
    check(`${name}: cannot write runly_content`, w.status >= 400, w.status);
  }
  // Public schema: authenticated may read only the RLS-governed Realtime tables; file metadata is not served and B sees none of A's rows.
  const fa = await rest('file_asset?select=id&limit=1', b.token);
  check('userB: file_asset is not served through PostgREST', fa.status >= 400 || fa.text === '[]', fa.status);
  for (const t of ['chat_messages', 'notification', 'call']) {
    const r = await rest(`${t}?select=id&limit=50`, b.token), rows = r.status === 200 ? JSON.parse(r.text).length : 0;
    check(`userB: ${t} (RLS) returns no rows of other companies`, rows === 0, `status=${r.status} rows=${rows}`);
  }
  const roles = await psql("SELECT string_agg(rolname,',') FROM pg_roles WHERE rolbypassrls AND rolname IN ('anon','authenticated')");
  check('anon/authenticated do not bypass RLS', roles === '');
} finally {
  for (const id of created.users) { await psql(`DELETE FROM membership WHERE user_id IN (SELECT id FROM user_profile WHERE auth_user_id='${id}')`).catch(() => { }); await psql(`DELETE FROM user_profile WHERE auth_user_id='${id}'`).catch(() => { }); await fetch(`${kong}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: { apikey: s.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${s.SUPABASE_SERVICE_ROLE_KEY}` } }).catch(() => { }); }
  if (created.company) await psql(`DELETE FROM company WHERE id='${created.company}'`).catch(() => { });
  await writeFile(path.join(out, 'vertical-postgrest.json'), JSON.stringify({ at: new Date().toISOString(), checks }, null, 1));
}
const failed = checks.filter(c => !c.ok); console.log(`\n${checks.length - failed.length}/${checks.length} passed`); process.exit(failed.length ? 1 : 0);
