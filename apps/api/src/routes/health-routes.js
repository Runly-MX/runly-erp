import { Hono } from 'hono';

export function createHealthRoutes({ readiness, formatLogTimestamp, getConfiguredTimeZone, now = () => new Date() }) {
  const app = new Hono();
  app.get('/health', c => {
    const time = now();
    c.header('Cache-Control', 'no-store');
    // Release commit baked into the image (RUNLY_BUILD_SHA); lets support tell which API answers.
    return c.json({ ok: true, name: 'Runly API', build: process.env.RUNLY_BUILD_SHA || 'dev', time: time.toISOString(),
      localTime: formatLogTimestamp(time), timeZone: getConfiguredTimeZone() });
  });
  app.get('/ready', async c => {
    const result = await readiness.check();
    c.header('Cache-Control', 'no-store');
    return c.json(result, result.ok ? 200 : 503);
  });
  return app;
}
