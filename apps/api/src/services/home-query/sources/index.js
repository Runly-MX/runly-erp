// The closed list of Home query sources (Home 2.1 Q4) and their registry
// capabilities: one tool per source, carrying the read permission its own
// module requires. The capability registry MirAI uses decides availability
// (module installed + enabled for the company + permission in the active company).
import { createInventorySource } from './inventory.js';
import { createFleetSources } from './fleet.js';
import { createPurchasesSources } from './purchases.js';
import { createWorkSources } from './work.js';
import { loadBuilderSources } from './builder.js';

export const sourceKey = (s) => `${s.module}:${s.entity}`;
export const sourceTool = (s) => `home.${s.module}.${s.entity}`;
export const supportsPersistentResultSet = (s) => (s.module === 'runly.inventory' && s.entity === 'item') || s.module === 'runly.purchases';

export function createHomeSources({ prisma, extra = [] }) {
  return [
    createInventorySource({ prisma }),
    ...createFleetSources({ prisma }),
    ...createPurchasesSources({ prisma }),
    ...createWorkSources({ prisma }),
    ...extra,
  ];
}

// Registry entries: { moduleKey, label, tools: [{ name, permission }] } (no run(): the Home never calls a tool for its effects).
export function sourceCapabilities(sources) {
  const byModule = new Map();
  for (const s of sources) {
    const cap = byModule.get(s.module) ?? { moduleKey: s.module, label: s.label, summary: '', tools: [], actions: [] };
    cap.tools.push({ name: sourceTool(s), permission: s.permission });
    byModule.set(s.module, cap);
  }
  return [...byModule.values()];
}

const CATALOG_MS = 30_000;

// Builder (RME3) modules add sources through manifest.homeQueries and come and go with
// installs. The catalog looks at most every 30 s and rebuilds the service (and its
// registry) only when those modules changed; a failed look keeps the last good one.
export function createHomeQueryCatalog({ prisma, base, build }) {
  let state = { at: 0, signature: null, service: build(base) };
  let pending = null;
  return function current() {
    if (Date.now() - state.at < CATALOG_MS) return Promise.resolve(state.service);
    pending ??= loadBuilderSources(prisma)
      .then(({ signature, sources }) => {
        if (signature !== state.signature) state = { ...state, signature, service: build([...base, ...sources]) };
        return state.service;
      })
      .catch((err) => { console.error('[home-query] builder sources', err?.message); return state.service; })
      .finally(() => { state.at = Date.now(); pending = null; });
    return pending;
  };
}
