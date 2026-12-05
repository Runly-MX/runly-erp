import { createContext, useContext } from 'react';

// Optional in ERP; mandatory for the portable host. Never changes global fetch.
const RuntimeAdapters = createContext(null);
const browserFetch = (...args) => globalThis.fetch(...args);
// The ERP host may install an instance-aware fetch (offline reads, reachability signals) for renderers
// that run without runtime adapters. Portable hosts keep passing their own transport.
let hostFetch = browserFetch;
export function setHostFetch(fn) { hostFetch = typeof fn === 'function' ? fn : browserFetch; }
export const RuntimeAdaptersProvider = RuntimeAdapters.Provider;
export function useRuntimeAdapters() { return useContext(RuntimeAdapters); }
export function useRuntimeFetch() {
  const adapters = useRuntimeAdapters();
  if (!adapters) return hostFetch;
  if (typeof adapters.transport?.fetch !== 'function') throw new Error('RUNTIME_TRANSPORT_REQUIRED');
  return adapters.transport.fetch;
}
