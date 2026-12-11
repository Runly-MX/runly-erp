import { useAuth } from "./AuthProvider";
import { useActiveCompany } from "../company/ActiveCompanyProvider.jsx";
import { knowsPermission } from "./permissionKnown.js";

// true only when the loaded profile (for the active company) holds `key`. Use it to enable background queries.
export function useCan(key) {
  const { userProfile, profileCompanyId } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  return knowsPermission(userProfile, key, { profileCompanyId, activeCompanyId });
}
