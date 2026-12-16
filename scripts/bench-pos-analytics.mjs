// F05-A performance measurement on a disposable postgres:18 container (current schema, indexes included).
//   node scripts/bench-pos-analytics.mjs [--orders 100000]
// Synthetic ledger: 3 outlets, 6 terminals, 40 operators, 2000 products, 3 lines per order, 1 payment per order,
// ~2% returns, ~0.5% cancellations, spread over 365 days. Reports median of 5 runs per query. Owns and removes its container.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir, cpus, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const orders = Number(process.argv[process.argv.indexOf('--orders') + 1]) || 100000;
const name = `runly-analytics-bench-${process.pid}-${Date.now()}`;
const image = 'postgres:18-alpine';
const root = resolve(import.meta.dirname, '..');
const scratch = mkdtempSync(join(tmpdir(), 'runly-bench-'));
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
const psql = (sql) => run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'commerce_test', '-v', 'ON_ERROR_STOP=1', '-At', '-c', sql]);
let created = false;
try {
  run('docker', ['image', 'inspect', image, '--format', '{{.Id}}']);
  run('docker', ['run', '--pull=never', '--rm', '-d', '--name', name, '--label', 'runly.analytics-bench=true', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=commerce_test', '-p', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql', image]);
  created = true;
  for (let i = 0; i < 100; i++) { if (spawnSync('docker', ['exec', name, 'pg_isready', '-U', 'postgres', '-d', 'commerce_test'], { stdio: 'ignore' }).status === 0) break; await delay(100); }
  const port = run('docker', ['port', name, '5432']).trim().split(':').at(-1);
  const url = `postgresql://postgres@127.0.0.1:${port}/commerce_test`;
  const sqlFile = join(scratch, 'schema.sql');
  run(process.execPath, [resolve(root, 'node_modules/prisma/build/index.js'), 'migrate', 'diff', '--from-empty', '--to-schema', resolve(root, 'prisma/schema.prisma'), '--script', '--output', sqlFile], { env: { ...process.env, DIRECT_URL: url } });
  run('docker', ['cp', sqlFile, `${name}:/tmp/schema.sql`]);
  run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'commerce_test', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '/tmp/schema.sql']);

  const t0 = Date.now();
  const seed = `
    DO $$
    DECLARE co uuid := uuidv7(); o1 uuid; o2 uuid; o3 uuid; cat uuid;
    BEGIN
      INSERT INTO company(id,name,slug,updated_at) VALUES (co,'Bench','bench',now());
      CREATE TABLE bench_ctx AS SELECT co AS company;
      INSERT INTO pos_outlet(company_id,name,mode,timezone,updated_at) SELECT co,'Sucursal '||g,'RETAIL','America/Mexico_City',now() FROM generate_series(1,3) g;
      INSERT INTO pos_terminal(company_id,outlet_id,name,updated_at) SELECT co,o.id,'Caja '||t,now() FROM pos_outlet o, generate_series(1,2) t WHERE o.company_id=co;
      INSERT INTO pos_payment_method(company_id,name,code,kind,updated_at) VALUES (co,'Efectivo','cash','CASH',now()),(co,'Tarjeta','card','CARD',now());
      INSERT INTO user_profile(id,auth_user_id,display_name,email,updated_at) SELECT uuidv7(),uuidv7(),'Operador '||g,'bench'||g||'@example.test',now() FROM generate_series(1,40) g;
      INSERT INTO catalog_category(id,company_id,name,slug,updated_at) SELECT uuidv7(),co,'Categoria '||g,'cat'||g,now() FROM generate_series(1,20) g;
      INSERT INTO catalog_product(id,company_id,category_id,name,slug,sku,price,track_stock,updated_at)
        SELECT uuidv7(),co,(SELECT id FROM catalog_category WHERE company_id=co ORDER BY slug LIMIT 1 OFFSET (g%20)),'Producto '||g,'p'||g,'SKU'||g,10+g%90,true,now() FROM generate_series(1,2000) g;
    END $$;
    CREATE TABLE bench_ops AS SELECT row_number() OVER () AS n, id FROM user_profile;
    CREATE TABLE bench_terms AS SELECT row_number() OVER () AS n, id, outlet_id FROM pos_terminal;
    CREATE TABLE bench_prods AS SELECT row_number() OVER (ORDER BY slug) AS n, id, name, sku FROM catalog_product;
    CREATE TABLE bench_pm AS SELECT row_number() OVER (ORDER BY code) AS n, id FROM pos_payment_method;
    INSERT INTO pos_order(company_id,outlet_id,terminal_id,order_number,status,currency,created_by_id,opened_at,paid_at,subtotal_amount,tax_amount,total_amount,paid_amount,updated_at)
      SELECT c.company, t.outlet_id, t.id, g, 'PAID','MXN', op.id, ts, ts, 0,0,0,0, now()
      FROM bench_ctx c, generate_series(1,${orders}) g
      CROSS JOIN LATERAL (SELECT now() - interval '1 day' * (((g::bigint * 7919) % 365000) / 1000.0) AS ts) x
      JOIN bench_terms t ON t.n = 1 + (g % 6)
      JOIN bench_ops op ON op.n = 1 + (g % 40);
    INSERT INTO pos_order_line(order_id,product_id,product_name,sku,quantity,quantity_unit,unit_price,discount_amount,tax_rate,tax_amount,total_amount,updated_at)
      SELECT o.id, p.id, p.name, p.sku, 1+(o.order_number%3), 'PIECE', 50, 0, 16, 8*(1+(o.order_number%3)), 58*(1+(o.order_number%3)), now()
      FROM pos_order o, generate_series(1,3) l JOIN LATERAL (SELECT * FROM bench_prods WHERE n = 1 + ((o.order_number*7 + l*13) % 2000)) p ON true;
    UPDATE pos_order o SET subtotal_amount=s.sub, tax_amount=s.tax, total_amount=s.tot, paid_amount=s.tot FROM (SELECT order_id, sum(total_amount-tax_amount) sub, sum(tax_amount) tax, sum(total_amount) tot FROM pos_order_line GROUP BY order_id) s WHERE s.order_id=o.id;
    INSERT INTO pos_payment(company_id,order_id,payment_method_id,amount,status,paid_at,created_by_id)
      SELECT o.company_id,o.id,pm.id,o.total_amount,'CAPTURED',o.paid_at,o.created_by_id FROM pos_order o JOIN bench_pm pm ON pm.n = 1 + (o.order_number % 2);
    -- sessions: one per terminal, wide window (cash report volume = 6 sessions per day is excessive; one per terminal per month)
    INSERT INTO pos_session(company_id,outlet_id,terminal_id,opened_by_id,status,currency,opening_cash_amount,opened_at,closed_at,expected_cash_amount,counted_cash_amount,difference_amount)
      SELECT t.company_id,t.outlet_id,t.id,(SELECT id FROM bench_ops LIMIT 1),'CLOSED','MXN',500,d,d+interval '10 hours',500,500,0
      FROM pos_terminal t, generate_series(now()-interval '365 days', now(), interval '1 day') d;
    -- returns (2%) and cancellations (0.5%)
    CREATE TABLE bench_ref AS SELECT o.id AS order_id, o.company_id, o.order_number, o.paid_at + interval '1 hour' AS at, (SELECT id FROM pos_session s WHERE s.terminal_id=o.terminal_id LIMIT 1) AS session_id, (o.order_number % 200 = 0) AS is_cancel
      FROM pos_order o WHERE o.order_number % 50 = 0;
    INSERT INTO pos_refund(company_id,order_id,session_id,amount,currency,reason,created_by_id,created_at)
      SELECT company_id,order_id,session_id,58,'MXN','Bench',(SELECT id FROM bench_ops LIMIT 1),at FROM bench_ref;
    INSERT INTO pos_refund_line(refund_id,order_line_id,quantity,amount,subtotal_amount,tax_amount,restock)
      SELECT r.id,(SELECT id FROM pos_order_line l WHERE l.order_id=r.order_id LIMIT 1),1,58,50,8,false FROM pos_refund r;
    INSERT INTO pos_sale_cancellation(company_id,order_id,refund_id,receipt_id,session_id,reason,created_by_id,created_at)
      SELECT r.company_id,r.order_id,r.id,uuidv7(),r.session_id,'Bench',r.created_by_id,r.created_at FROM pos_refund r JOIN bench_ref b ON b.order_id=r.order_id AND b.is_cancel;
    INSERT INTO catalog_stock_balance(company_id,product_id,outlet_id,scope,quantity) SELECT company_id,id,(SELECT id FROM pos_outlet LIMIT 1),'OUTLET',100 FROM catalog_product;
    ANALYZE;`;
  writeFileSync(join(scratch, 'seed.sql'), seed);
  run('docker', ['cp', join(scratch, 'seed.sql'), `${name}:/tmp/seed.sql`]);
  run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'commerce_test', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '/tmp/seed.sql']);
  // F05-A costs: a cost history for every product dated before the whole ledger, then the stamping triggers; the set-based backfill is timed.
  psql(`INSERT INTO catalog_product_cost(company_id,product_id,unit_cost,currency,effective_from) SELECT company_id,id,10+(abs(hashtext(sku))%30),'MXN',now()-interval '2 years' FROM catalog_product; UPDATE catalog_product SET brand='Marca '||(abs(hashtext(sku))%25), min_stock=20 WHERE (abs(hashtext(sku))%3)=0`);
  run('docker', ['cp', resolve(root, 'prisma/migrations/20270302000100_pos_cost_triggers/migration.sql'), `${name}:/tmp/triggers.sql`]);
  run('docker', ['exec', name, 'psql', '-U', 'postgres', '-d', 'commerce_test', '-v', 'ON_ERROR_STOP=1', '-q', '-f', '/tmp/triggers.sql']);
  const tb = Date.now();
  psql('SELECT count(*) FROM (SELECT pos_stamp_line_cost(id) FROM pos_order) x; ANALYZE pos_order_line');
  console.log(`cost backfill (stamp ${orders} orders set-based): ${((Date.now() - tb) / 1000).toFixed(1)} s; stamped lines: ${psql('SELECT count(*) FROM pos_order_line WHERE unit_cost IS NOT NULL').trim()}`);
  const counts = psql(`SELECT (SELECT count(*) FROM pos_order),(SELECT count(*) FROM pos_order_line),(SELECT count(*) FROM pos_payment),(SELECT count(*) FROM pos_refund),(SELECT count(*) FROM pos_sale_cancellation),(SELECT count(*) FROM pos_session)`).trim();
  const company = psql('SELECT company FROM bench_ctx').trim();
  console.log(`env: ${process.platform} ${cpus()[0]?.model.trim()} x${cpus().length}, ${(totalmem() / 2 ** 30).toFixed(0)} GiB RAM, postgres:18-alpine in docker (tmpfs)`);
  console.log(`volume: orders|lines|payments|refunds|cancellations|sessions = ${counts}; seeded in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

  // Measure through the real router on the real service.
  process.env.RUNLY_BENCH_URL = url; process.env.RUNLY_BENCH_COMPANY = company;
  const r = spawnSync(process.execPath, [resolve(root, 'scripts/bench-pos-analytics-run.mjs')], { cwd: root, env: { ...process.env, RUNLY_BENCH_URL: url, RUNLY_BENCH_COMPANY: company }, stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally {
  if (created && process.argv.includes('--keep')) console.log(`kept container ${name}`);
  else if (created) spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
  rmSync(scratch, { recursive: true, force: true });
}
