import { runly } from "./runly";
import { requestWithRetry } from "./withTimeout";

// One cache entry for GET /instance/status: boot, route guard, login and public site share it.
// CompanyBranding and the setup wizard already invalidate this key after a change.
export const instanceStatusQuery = {
  queryKey: ["instance-status"],
  // Bounded: a stalled request keeps the boot loader up until it fails, then the retry screen appears.
  queryFn: () => requestWithRetry(() => runly.instance.status(), { ms: 8000, label: "instancia" }),
  staleTime: 30_000,
};
