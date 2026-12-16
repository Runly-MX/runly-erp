// Runner for bench-pos-analytics.mjs: times each analytics query through the HTTP router, median of 5 (first run is a warm-up).
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Hono } from 'hono';
import { createPosAnalyticsRouter } from '../apps/api/src/routes/pos/pos-analytics-routes.js';

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.RUNLY_BENCH_URL }) });
const company = process.env.RUNLY_BENCH_COMPANY;
const app = new Hono();
app.use('*', async (c, next) => { c.set('companyId', company); c.set('userId', '00000000-0000-7000-8000-000000000001'); c.set('userContext', { isAdmin: true, permissionSet: new Set() }); return next(); });
app.route('', createPosAnalyticsRouter({ prisma: db, requireAnyPermission: () => async (c, next) => next() }));
const day = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return d.toLocaleDateString('sv-SE'); };
const P30 = `from=${day(29)}&to=${day(0)}`, P365 = `from=${day(364)}&to=${day(0)}`;
const cases = [
  ['overview 30 d', `/pos/analytics/overview?${P30}`], ['overview 365 d', `/pos/analytics/overview?${P365}`],
  ['sales by day 365 d', `/pos/analytics/sales?${P365}&group=day`], ['sales by product 365 d', `/pos/analytics/sales?${P365}&group=product&pageSize=50`],
  ['sales by hour 30 d', `/pos/analytics/sales?${P30}&group=hour`], ['transactions 30 d page 1', `/pos/analytics/transactions?${P30}&pageSize=50`],
  ['transactions 365 d page 1', `/pos/analytics/transactions?${P365}&pageSize=50`], ['returns 365 d', `/pos/analytics/returns?${P365}`], ['cancellations 365 d', `/pos/analytics/cancellations?${P365}`],
  ['cash 30 d', `/pos/analytics/cash?${P30}`], ['inventory 30 d', `/pos/analytics/inventory?${P30}`],
  ['sales by brand 365 d (cost)', `/pos/analytics/sales?${P365}&group=brand&pageSize=50`], ['profitability product 365 d', `/pos/analytics/profitability?${P365}&group=product&pageSize=50`],
  ['inventory valued, low stock', `/pos/analytics/inventory?${P30}&lowOnly=true`], ['inventory low rotation', `/pos/analytics/inventory?${P365}&lowRotationOnly=true`], ['cost list', '/pos/analytics/costs?pageSize=50'],
  ['export transactions 30 d (csv)', `/pos/analytics/export?report=transactions&format=csv&${P30}`],
];
const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log('query | status | median ms | max ms | payload KiB');
for (const [label, path] of cases) {
  const times = []; let status = 0, size = 0;
  for (let i = 0; i < 6; i++) { const t = performance.now(); const res = await app.request(path); const body = await res.text(); const ms = performance.now() - t; if (i > 0) times.push(ms); status = res.status; size = body.length; if (res.status !== 200 && i === 0) console.log('  body:', body.slice(0, 200)); }
  console.log(`${label} | ${status} | ${median(times).toFixed(0)} | ${Math.max(...times).toFixed(0)} | ${(size / 1024).toFixed(1)}`);
}
await db.$disconnect();
