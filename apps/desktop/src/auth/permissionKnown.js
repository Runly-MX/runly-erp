// Whether the client KNOWS this person holds a permission, so a background poll can skip a request the server would answer
// with 403. Pure. Unknown (profile not loaded, or loaded for another company than the active one) counts as "no", and the
// poll starts when the profile settles. The server stays the authority: this only avoids requests already known to fail.
export function knowsPermission(userProfile, key, { profileCompanyId = null, activeCompanyId = null } = {}) {
  if (!userProfile) return false;
  if (profileCompanyId && activeCompanyId && profileCompanyId !== activeCompanyId) return false;
  return Boolean(userProfile.isAdmin || (userProfile.permissions ?? []).includes(key));
}
