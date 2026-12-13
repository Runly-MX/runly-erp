// Native manifests declare a module gate. Generated RME3 manifests historically
// declare entity permissions instead; at least one real declared read grant is
// required, and every endpoint still checks its own entity permission.
export function canReadModule(module, can) {
  if (typeof module.manifest?.acl?.module === 'string') return can(module.manifest.acl.module);
  return module.key?.startsWith('custom.') && (module.manifest?.permissions ?? []).some(p => typeof p.key === 'string' && p.key.endsWith('.read') && can(p.key));
}
