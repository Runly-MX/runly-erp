// One structured JSON line per AI failure or recovery, in the same console format the MCP server uses (docker logs).
// Only classified codes and identifiers: never keys, prompts, messages, provider error bodies or business data.
const KEYS = ['operationId', 'task', 'surface', 'provider', 'gateway', 'model', 'stage', 'stopReason', 'failure', 'status', 'finishReason',
  'attempt', 'attempts', 'outputTokens', 'inputTokens', 'fallback', 'fallbackReason', 'nextTarget', 'route', 'ms'];
const clean = (v) => (typeof v === 'string' ? v.replace(/[^\w.:/ -]/g, '').slice(0, 80) : Number.isFinite(v) ? v : v === null || typeof v === 'boolean' ? v : undefined);

export function logAi(event, fields = {}, level = 'warn') {
  const line = { event, at: new Date().toISOString() };
  for (const k of KEYS) { const v = clean(fields[k]); if (v !== undefined) line[k] = v; }
  console[level](JSON.stringify(line));
}
