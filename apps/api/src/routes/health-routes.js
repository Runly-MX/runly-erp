import { Hono } from 'hono';
import { labIdentity } from '../lib/lab-identity.js';

export function createHealthRoutes({ readiness, formatLogTimestamp, getConfiguredTimeZone, now = () => new Date() }) {
  const app = new Hono();
  const lab = labIdentity(); // private E2E instances only (RUNLY_LAB_ID); null everywhere else
  app.get('/health', c => {
    const time = now();
    c.header('Cache-Control', 'no-store');
    return c.json({ ok: true, name: 'Runly API', time: time.toISOString(),
      localTime: formatLogTimestamp(time), timeZone: getConfiguredTimeZone(), ...(lab ? { lab } : {}) });
  });
  app.get('/ready', async c => {
    const result = await readiness.check();
    c.header('Cache-Control', 'no-store');
    return c.json(result, result.ok ? 200 : 503);
  });
  return app;
}
