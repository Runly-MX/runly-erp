import { createMcpAccess } from '../../mcp/access.js';

// Builds the discovery context from the AUTHENTICATED identity only. The model never supplies
// companyId, user or permissions. Lookups are memoized per request through createMcpAccess' cache
// (one membership read, one grants read, two module reads) and never across requests, so a revoked
// permission or a disabled module disappears on the next request.
export async function buildDiscoveryContext({ prisma, authUserId, companyId, surface, cache = new Map(), resultSet = null, policyAllows = null }) {
  const access = createMcpAccess(prisma, cache);
  const actx = await access.company(authUserId, companyId);
  const modules = await access.modules(actx);
  // Official manifests are keyed atlas.* in some installs; capabilities use runly.*.
  const moduleKeys = new Set(modules.flatMap(m => [m.key, m.key.replace(/^atlas\./, 'runly.')]));
  return { surface, can: actx.can, moduleKeys, administrator: false, resultSet, ...(policyAllows ? { policyAllows } : {}) };
}
