// The person's Home conversations (history): pinned first, then by last activity, 20 per page; search by title,
// archived view and "Eliminadas" (kept 30 days: restore or delete permanently). Only titles and previews are read here, never the messages of every conversation.
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import { convKey, listKey, messagesKey } from "./useHomeConversation";

export function useHomeConversations({ q = "", status = "active", enabled = true } = {}) {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const list = useInfiniteQuery({
    queryKey: [...listKey(activeCompanyId), { q: q.trim(), status }],
    queryFn: ({ pageParam, signal }) => runly.home.conversations.list({ cursor: pageParam, q: q.trim(), status }, token, signal),
    initialPageParam: undefined,
    getNextPageParam: (last) => last?.nextCursor ?? undefined,
    enabled: Boolean(token && activeCompanyId) && enabled,
    staleTime: 30_000,
  });
  const pages = list.data?.pages ?? [];
  const pinned = pages[0]?.pinned ?? [];
  const pinnedIds = new Set(pinned.map((c) => c.id));
  const items = pages.flatMap((p) => p.items ?? []).filter((c) => !pinnedIds.has(c.id));

  const after = (conv) => {
    if (conv?.id) queryClient.setQueryData(convKey(activeCompanyId, conv.id), (prev) => (prev ? { ...prev, ...conv } : prev));
    queryClient.invalidateQueries({ queryKey: listKey(activeCompanyId) });
  };
  const update = useMutation({
    mutationFn: ({ id, patch }) => runly.home.conversations.update(id, patch, token),
    onSuccess: after,
  });
  const restore = useMutation({
    mutationFn: (id) => runly.home.conversations.restore(id, token),
    onSuccess: after,
  });
  const remove = useMutation({
    mutationFn: (arg) => (typeof arg === "string" ? runly.home.conversations.remove(arg, token) : runly.home.conversations.remove(arg.id, token, { permanent: arg.permanent })),
    onSuccess: (_out, arg) => {
      const id = typeof arg === "string" ? arg : arg.id;
      queryClient.removeQueries({ queryKey: convKey(activeCompanyId, id) });
      queryClient.removeQueries({ queryKey: messagesKey(activeCompanyId, id) });
      queryClient.invalidateQueries({ queryKey: listKey(activeCompanyId) });
    },
  });

  return {
    pinned,
    items,
    loading: list.isLoading,
    error: list.error,
    refetch: list.refetch,
    hasMore: Boolean(list.hasNextPage),
    loadMore: list.fetchNextPage,
    loadingMore: list.isFetchingNextPage,
    update,
    remove,
    restore,
  };
}
