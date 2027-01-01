import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";

// Keys start with "fleet" so the realtime fleet.changed invalidation reaches them.
function useLogQuery(key, queryFn, enabled = true) {
  const token = useAuth().session?.access_token ?? null;
  const { activeCompanyId } = useActiveCompany();
  return useQuery({
    queryKey: ["fleet", "log", activeCompanyId, ...key],
    queryFn: () => queryFn(token),
    enabled: Boolean(token) && enabled,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
  });
}

export const useLogOptions = (enabled = true) => useLogQuery(["options"], (token) => runly.fleet.log.options(token).then((r) => r.data), enabled);
export const useLogSummary = (filters) => useLogQuery(["summary", filters], (token) => runly.fleet.log.summary(filters, token).then((r) => r.data));
export const useLogEntries = (filters) => useLogQuery(["entries", filters], (token) => runly.fleet.log.list(filters, token));

function useLogMutation(run) {
  const token = useAuth().session?.access_token ?? null;
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input) => run(input, token),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["fleet"] }),
  });
}

export const useSaveLogEntry = () => useLogMutation(({ id, data }, token) => (id ? runly.fleet.log.update(id, data, token) : runly.fleet.log.create(data, token)));
export const useFinishTrip = () => useLogMutation(({ id, data }, token) => runly.fleet.log.finish(id, data, token));
export const useRemoveLogEntry = () => useLogMutation((id, token) => runly.fleet.log.remove(id, token));

export const useLedgerLink = (enabled) => useLogQuery(["ledger"], (token) => runly.fleet.log.ledger(token).then((r) => r.data), enabled);
export const useSaveLedgerLink = () => useLogMutation((data, token) => runly.fleet.log.saveLedger(data, token));
export const useSyncLedgerLink = () => useLogMutation((_input, token) => runly.fleet.log.syncLedger(token).then((r) => r.data));

export function useLogPermissions() {
  const { userProfile } = useAuth();
  const can = (action) => Boolean(userProfile?.isAdmin || userProfile?.permissions?.includes(`fleet.log.${action}`));
  return { read: can("read"), create: can("create"), update: can("update"), remove: can("delete"),
    ledger: Boolean(userProfile?.isAdmin || userProfile?.permissions?.includes("ledger.transactions.create")) };
}
