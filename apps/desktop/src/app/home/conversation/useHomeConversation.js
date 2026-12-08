// One Home conversation (Home 3 Block B): the conversation and its structured memory, its messages in pages
// (newest first, 30 per page), and the turns in flight. A turn is shown at once (optimistic), sent with a clientKey
// and, on failure, retried with the same key, so the server never stores it twice. No message is ever written
// before the server confirms it, and a conversation exists only once its first turn is stored.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import { workSessionId } from "../../../lib/universal/workSession";
import { mergeMessages, newClientKey, optimisticUser } from "./turns";

export const convKey = (companyId, id) => ["home-conv", companyId, id];
export const messagesKey = (companyId, id) => ["home-conv-messages", companyId, id];
export const listKey = (companyId) => ["home-convs", companyId];
// The live result of a plan; HomeQueryWorkspace reads the same key, so a fresh turn's answer is never asked twice.
export const queryKey = (companyId, plan) => {
  const { present: _present, ...rest } = plan ?? {};
  return ["home-query", companyId, rest];
};

// Replies created in this tab by an explicit action ("exporta a Excel"): their export runs once, when shown, and
// never again (not after a reload, a remount, another device or a re-render). Lives only in memory.
const freshActions = new Map();
export const takeFreshAction = (replyKey) => {
  const action = freshActions.get(replyKey);
  freshActions.delete(replyKey);
  return action ?? null;
};
// Replies answered in this tab: shown expanded with the answer the turn already returned (no second request).
const freshReplies = new Set();
export const isFreshReply = (replyKey) => freshReplies.has(replyKey);

export function useHomeConversation(id, { onCreated } = {}) {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const enabled = Boolean(token && activeCompanyId && id);

  const conversation = useQuery({
    queryKey: convKey(activeCompanyId, id),
    queryFn: ({ signal }) => runly.home.conversations.get(id, token, signal),
    enabled,
    retry: false,
  });
  const messages = useInfiniteQuery({
    queryKey: messagesKey(activeCompanyId, id),
    queryFn: ({ pageParam, signal }) => runly.home.conversations.messages(id, { before: pageParam }, token, signal),
    initialPageParam: undefined,
    getNextPageParam: (last) => (last?.hasMore ? last.items[0]?.id : undefined),
    enabled,
    retry: false,
    // Another tab or device may have added turns: a return to this tab reads them (even within the stale time).
    refetchOnWindowFocus: "always",
  });

  const [pending, setPending] = useState([]);
  const creating = useRef(null);
  const idRef = useRef(id);
  idRef.current = id;

  // Confirmed turn -> caches (no refetch): the messages, the conversation (memory follows the last result), the list.
  const settle = useCallback((out, turn) => {
    const convId = out.conversation.id;
    const added = [out.user, out.reply].filter(Boolean);
    queryClient.setQueryData(messagesKey(activeCompanyId, convId), (data) => {
      if (!data?.pages?.length) return { pages: [{ items: added, hasMore: false }], pageParams: [undefined] };
      const [first, ...rest] = data.pages;
      const have = new Set(first.items.map((m) => m.id));
      return { ...data, pages: [{ ...first, items: [...first.items, ...added.filter((m) => !have.has(m.id))] }, ...rest] };
    });
    // The memory is the server's (Block C: several contexts, stale-safe); a turn that changed nothing keeps the cached one.
    queryClient.setQueryData(convKey(activeCompanyId, convId), (prev) => ({
      ...out.conversation,
      memory: out.memory ?? prev?.memory ?? { state: {}, version: 0, updatedAt: null },
    }));
    if (out.response && out.reply?.home?.plan) queryClient.setQueryData(queryKey(activeCompanyId, out.reply.home.plan), out.response);
    if (out.reply?.clientKey && !out.replayed) {
      freshReplies.add(out.reply.clientKey);
      if (turn.user.kind === "query" && turn.user.action) freshActions.set(out.reply.clientKey, { action: turn.user.action, format: turn.user.format ?? null });
    }
    queryClient.invalidateQueries({ queryKey: listKey(activeCompanyId) });
  }, [queryClient, activeCompanyId]);

  const post = useCallback(async (turn, controller, onEvent) => {
    // A second turn sent while the first one is still creating the conversation waits for its id.
    let target = idRef.current;
    if (!target && creating.current) target = await creating.current.catch(() => null);
    const isNew = !target;
    // Block E1: a MirAI turn streams its progress and answer text; every other turn is a plain request.
    const request = turn.user.kind === "mirai"
      ? runly.home.conversations.turnStream(target ?? "new", turn, token, controller.signal, workSessionId(), onEvent)
      : runly.home.conversations.turn(target ?? "new", turn, token, controller.signal, workSessionId());
    if (isNew) creating.current = request.then((o) => o.conversation.id);
    const out = await request;
    settle(out, turn);
    if (isNew) onCreated?.(out.conversation.id);
    return out;
  }, [token, settle, onCreated]);

  const run = useCallback(async (entry) => {
    const controller = new AbortController();
    setPending((list) => list.map((p) => (p.clientKey === entry.clientKey ? { ...p, status: "sending", error: null, controller, live: null } : p)));
    // Streamed progress is gathered here and painted at most once per frame (no re-render per token).
    const live = { stage: null, tool: null, text: "" };
    let frame = 0;
    const paint = () => {
      frame = 0;
      if (controller.signal.aborted) return;
      setPending((list) => list.map((p) => (p.clientKey === entry.clientKey ? { ...p, live: { ...live } } : p)));
    };
    const onEvent = (e) => {
      if (e.type === "stage") { live.stage = e.stage; live.tool = e.tool ?? null; }
      else if (e.type === "delta") live.text += e.text ?? "";
      else if (e.type === "reset") live.text = "";
      if (!frame) frame = requestAnimationFrame(paint);
    };
    try {
      const out = await post(entry.turn, controller, onEvent);
      cancelAnimationFrame(frame);
      setPending((list) => list.filter((p) => p.clientKey !== entry.clientKey));
      return out;
    } catch (err) {
      cancelAnimationFrame(frame);
      if (controller.signal.aborted) return null;
      const error = err?.status === 429 ? "Hay otras consultas en curso. Inténtalo en un momento." : err?.message ?? "No se pudo enviar.";
      setPending((list) => list.map((p) => (p.clientKey === entry.clientKey ? { ...p, status: "failed", error } : p)));
      return null;
    }
  }, [post]);

  // turn: { text, user, reply? } -> the stored turn, or null if it failed (it stays on screen with "Reintentar").
  const send = useCallback((turn) => {
    // The memory version this turn was composed on: the server never lets an older one replace a newer active context.
    const version = idRef.current ? queryClient.getQueryData(convKey(activeCompanyId, idRef.current))?.memory?.version : undefined;
    // replyView (what the quote looks like on screen) never goes to the server: it names the message by replyTo only.
    const { replyView, ...sent } = turn;
    const full = { ...sent, text: turn.text ?? "", clientKey: newClientKey(), ...(typeof version === "number" ? { baseVersion: version } : {}) };
    const entry = { clientKey: full.clientKey, turn: full, message: optimisticUser({ ...full, replyView }), status: "sending", error: null, controller: null };
    setPending((list) => [...list, entry]);
    return run(entry);
  }, [run, queryClient, activeCompanyId]);

  const retry = useCallback((clientKey) => {
    const entry = pending.find((p) => p.clientKey === clientKey);
    return entry ? run(entry) : null;
  }, [pending, run]);

  const cancel = useCallback((clientKey) => {
    setPending((list) => {
      list.find((p) => p.clientKey === clientKey)?.controller?.abort();
      return list.filter((p) => p.clientKey !== clientKey);
    });
  }, []);
  // "Detener" on a MirAI answer: the request is cancelled (the server stores nothing); what was shown stays on screen
  // as stopped, with the turn kept for "Reintentar" (same key) or "Descartar".
  const stop = useCallback((clientKey) => {
    setPending((list) => list.map((p) => {
      if (p.clientKey !== clientKey) return p;
      p.controller?.abort();
      return { ...p, status: "stopped", controller: null };
    }));
  }, []);
  // Leaving the Home (logout, another screen) cancels what is still running.
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  useEffect(() => () => pendingRef.current.forEach((p) => p.controller?.abort()), []);

  // A company switch or a new chat drops the turns of the previous one.
  const reset = useCallback(() => {
    setPending((list) => {
      list.forEach((p) => p.controller?.abort());
      return [];
    });
    creating.current = null;
  }, []);

  const items = useMemo(() => mergeMessages(id ? messages.data?.pages : [], pending), [id, messages.data, pending]);
  return {
    conversation: id ? conversation.data ?? null : null,
    activePlan: id ? conversation.data?.memory?.state?.active?.plan ?? null : null,
    memory: id ? conversation.data?.memory?.state ?? null : null,
    items,
    pending,
    loading: Boolean(id) && (conversation.isLoading || messages.isLoading),
    error: id ? conversation.error ?? messages.error ?? null : null,
    hasOlder: Boolean(messages.hasNextPage),
    loadOlder: messages.fetchNextPage,
    loadingOlder: messages.isFetchingNextPage,
    send,
    retry,
    cancel,
    stop,
    reset,
  };
}
