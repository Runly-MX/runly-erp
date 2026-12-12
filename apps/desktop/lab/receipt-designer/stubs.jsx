// F05-B editor lab: the only replaced pieces are the session, the active company and the API base URL. The screens,
// @runly/ui, the SDK and the API routes are the real ones (the lab backend serves them on a disposable database).
import { createRunlyClient } from "@runly/sdk";
const perms = () => (new URLSearchParams(location.search).get("perms") ?? "").split(",").filter(Boolean);
export function useAuth() { return { session: { access_token: "lab-token" }, userProfile: { isAdmin: false, permissions: perms() } }; }
export function useActiveCompany() { return { activeCompanyId: "lab-company" }; }
export const runly = createRunlyClient({ baseUrl: location.origin });
