import { useEffect, useState } from "react";
import { useRuntimeFetch } from "../lib/module-runtime/RuntimeAdapters.jsx";
import { buildApiHeaders } from "../lib/apiHeaders.js";
import { StatusCounters } from "../components/StatusCounters.jsx";
import { buildCounterItems, readCounts } from "./table-counters.js";
import { withParams } from "./table-query.js";
import { joinUrl } from "./runly-table-helpers.jsx";

// The counters of a TABLE blueprint. Counts come with the list response
// (`listCounts`: undefined until the first load) or from `counters.apiPath`.
// They respect search and the other filters, never their own.
export function RunlyStatusCounters({ counters, listCounts, query, active, onSelect, apiBaseUrl, token, companyId, refreshKey }) {
  const runtimeFetch = useRuntimeFetch();
  const [remoteCounts, setRemoteCounts] = useState(undefined);

  useEffect(() => {
    if (!counters.apiPath) return undefined;
    const controller = new AbortController();
    const params = new URLSearchParams(query);
    params.delete(counters.param);
    runtimeFetch(withParams(joinUrl(apiBaseUrl, counters.apiPath), params), {
      headers: buildApiHeaders(token, companyId),
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => setRemoteCounts(readCounts(json) ?? json?.data ?? null))
      .catch(() => { if (!controller.signal.aborted) setRemoteCounts(null); });
    return () => controller.abort();
  }, [runtimeFetch, counters.apiPath, counters.param, query, apiBaseUrl, token, companyId, refreshKey]);

  const counts = counters.apiPath ? remoteCounts : listCounts;
  if (counts === null) return null;
  return (
    <StatusCounters
      isLoading={counts === undefined}
      skeletonCount={counters.options.length + 1}
      items={counts ? buildCounterItems(counts, counters) : []}
      active={active}
      onSelect={(value) => onSelect(value === active ? "" : value)}
    />
  );
}
