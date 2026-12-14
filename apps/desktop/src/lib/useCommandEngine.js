// The one resolver behind Ctrl+K (CommandPalette) and the Home composer: local
// modules/pages/actions/commands, prefix modes ("/", "@", ">", "#", "?"), the
// permission-gated global search (GET /search) and the palette recents.
// Each surface owns its input, keyboard handling and layout; this owns results.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { useOfflineStore, OFFLINE_MODULES } from "@runly/offline";
import { useRuntimeModules } from "../app/useRuntimeModules";
import { useAuth } from "../auth/AuthProvider";
import { buildCommandItems } from "./commandPalette";
import {
  SEARCH_MIN_LENGTH,
  buildSearchExtras,
  fallbackNotice,
  isReallyEmpty,
  orderGroups,
  resolveSearchScope,
} from "./commandSearch";
import {
  PALETTE_MODES,
  filterGroupsForMode,
  isLocalMode,
  loadRecents,
  parseQuery,
  pushRecent,
  saveRecents,
  toRecent,
} from "./commandQuery";
import { useCommandSearch } from "./useCommandSearch";
import { QUICK_ACTIONS } from "./quickActionRegistry";
import { buildPaletteCommands } from "./paletteCommands";
import { visibleSettingsPages } from "./settingsPages";
import { randomCostume, setColoring, setCostume, setPlaying } from "./miraiCostume";
import { useThemeStore } from "../stores/theme";
import { useChatFloatStore } from "../modules/runly.chat/store/chatFloatStore";
import { useMiraiStatus } from "../modules/runly.chat/hooks/useMirAI";
import { openMiraiSidebar } from "../modules/runly.chat/lib/miraiPageContext";
import { isMiraiTabHidden, setMiraiTabHidden, useMiraiTabHidden } from "../modules/runly.chat/lib/miraiTabPreference";
import { isNaturalRequest } from "./universal/intents";
import { buildUniversal } from "./universal/universalItems";
import { performIntent } from "./universal/performIntent";
import { mergeContentResults, unreadItems, withPeopleActions } from "./universal/contextResults";
import { useContentSearch } from "./useContentSearch";
import { useActiveCompany } from "../company/ActiveCompanyProvider";
import { runly } from "./runly";
import { getConversationDisplayName } from "../modules/runly.chat/lib/chatUtils";

function runCommand(id) {
  if (id === "mirai-tab") {
    const hide = !isMiraiTabHidden();
    setMiraiTabHidden(hide);
    toast(hide ? "Botón de MirAI oculto. Alt+M para mostrarlo." : "Botón de MirAI visible.");
  } else if (id === "mirai-open") openMiraiSidebar();
  else if (id === "chat-float") {
    const store = useChatFloatStore.getState();
    const wasHidden = store.hidden;
    if (wasHidden) store.show();
    else store.hide();
    toast(wasHidden ? "Chat flotante visible." : "Chat flotante oculto.");
  } else if (id === "games") setPlaying(true);
  else if (id === "theme") useThemeStore.getState().toggle();
  else if (id === "fullscreen") {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => toast.error("El navegador no permitió la pantalla completa."));
  } else if (id === "copy-link") {
    navigator.clipboard?.writeText(window.location.href).then(() => toast.success("Enlace copiado."), () => toast.error("No se pudo copiar el enlace."));
  } else if (id === "reload") window.location.reload();
}

// analytics (Home only): { current, onQuery(query, text) } adds deterministic query rows (Home 2.1).
// inConversation (Home composer of an open MirAI conversation): whatever is typed (even "T2" or "si") continues the conversation first;
// an explicit search ("busca ...") keeps its own row above it, and the / @ # > ? prefixes keep their modes.
export function useCommandEngine({ query, active, activeModule = null, analytics = null, inConversation = false }) {
  const { availableModules } = useRuntimeModules();
  const isOnline = useOfflineStore((s) => s.isOnline);
  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const hasModule = (key) => availableModules.some((m) => m.key === key);

  const [widened, setWidened] = useState(false);
  // "@Inventario" chip: the person pinned the search to one module.
  const [scopeKey, setScopeKey] = useState(null);
  const scopeModule = scopeKey ? availableModules.find((m) => m.key === scopeKey) ?? null : null;
  const contextModule = scopeModule ?? activeModule;
  const { mode, text } = useMemo(() => parseQuery(query), [query]);
  const modeMeta = mode ? PALETTE_MODES[mode] : null;
  const trimmedQuery = text.trim();
  const { data: miraiStatus } = useMiraiStatus();
  const miraiAvailable = Boolean(miraiStatus?.available) && miraiStatus?.forbidden !== true;
  // Deterministic intents, "/" commands, "@" mentions and drafts (no AI), plus the search plan.
  // Home 2.1: what the person may query in this company (declarations only, no counts). Read when the Home
  // composer mounts, not on focus: a quick Enter must find the query row, not fall to the next suggestion.
  const { data: homeSources } = useQuery({
    queryKey: ["home-query-sources", activeCompanyId],
    queryFn: ({ signal }) => runly.home.sources(token, signal),
    enabled: Boolean(analytics && token && activeCompanyId && isOnline),
    staleTime: 5 * 60_000,
    select: (d) => d?.sources ?? [],
  });
  const universal = useMemo(
    () => (active ? buildUniversal({ mode, text, modules: availableModules, miraiAvailable, scopeKey, analytics: analytics ? { current: analytics.current, sources: homeSources ?? null } : null }) : null),
    [active, mode, text, availableModules, miraiAvailable, scopeKey, Boolean(analytics), analytics?.current, homeSources],
  );
  const plan = universal?.search ?? { text, moduleKey: null, sources: null, skip: true };
  const scope = plan.moduleKey && !scopeModule
    ? { ...resolveSearchScope(availableModules.find((m) => m.key === plan.moduleKey) ?? null, false), canWiden: false }
    : resolveSearchScope(contextModule, widened);
  const searchText = plan.text.trim();
  const searchActive = active && isOnline && !plan.skip && !isLocalMode(mode) && searchText.length >= SEARCH_MIN_LENGTH;
  const { response, loading, error, retry } = useCommandSearch({ enabled: searchActive, query: searchText, moduleKey: scope.moduleKey, sources: plan.sources, token, companyId: activeCompanyId });
  // H3: document content / OCR, after and independent of the general search.
  const contentActive = searchActive && (mode == null || mode === "records") && !plan.sources && hasModule("runly.files") && (!scope.moduleKey || scope.moduleKey === "runly.files");
  const content = useContentSearch({ enabled: contentActive, query: searchText, token, companyId: activeCompanyId });
  // H3: "mensajes sin leer" reads the Chat list cache the top bar badge keeps warm (same key and fetcher,
  // no history); it only subscribes while that intent is on screen.
  const wantUnread = Boolean(universal?.top.some((sec) => sec.items.some((it) => it.key === "intent:unread")));
  const { data: chatList } = useQuery({
    queryKey: ["chat-conversations"],
    queryFn: () => runly.chat.listConversations({}, token),
    enabled: wantUnread && Boolean(token) && hasModule("runly.chat"),
    staleTime: 30_000,
  });
  const [recents, setRecents] = useState(() => loadRecents());
  const isDark = useThemeStore((s) => s.isDark);
  const chatHidden = useChatFloatStore((s) => s.hidden);
  const miraiTabHidden = useMiraiTabHidden();
  const commands = useMemo(
    () =>
      buildPaletteCommands({
        miraiAvailable,
        miraiTabHidden,
        chatAvailable: availableModules.some((m) => m.key === "runly.chat"),
        chatHidden,
        isDark,
        fullscreenEnabled: Boolean(document.fullscreenEnabled),
        isFullscreen: Boolean(document.fullscreenElement),
      }),
    [miraiAvailable, miraiTabHidden, availableModules, chatHidden, isDark, active],
  );

  const { sections, flat } = useMemo(() => {
    // Closed surfaces render no results: skip the module/page scan at mount.
    if (!active) return { sections: [], flat: [] };
    const base = buildCommandItems({
      availableModules,
      activeModule: contextModule,
      query: mode === "people" ? "" : text,
      isOnline,
      offlineModuleKeys: OFFLINE_MODULES,
      // "@Inventario cisco" searches records of that module, not people.
      searchGroups: filterGroupsForMode(orderGroups(response?.groups ?? [], scope.moduleKey), mode === "people" && plan.moduleKey ? null : mode),
      mode,
      recents,
      commands,
      quickActions: QUICK_ACTIONS,
      settingsPages: visibleSettingsPages(availableModules, userProfile),
    });
    // An instruction in natural language: MirAI first, records that match it, and none of the generic suggestions.
    const natural = miraiAvailable && !mode && !scope.moduleKey && (isNaturalRequest(text) || (inConversation && text.trim().length > 0 && !/^[/@#>?]/.test(text.trim())));
    const extras = buildSearchExtras({ scope, response, searching: searchActive, askMirai: natural ? trimmedQuery : miraiAvailable && searchActive && !loading && !mode && searchText.length >= 3 ? searchText : null });
    const colorOf = (key) => availableModules.find((m) => m.key === key)?.color;
    const top = [...(universal?.top ?? [])];
    if (wantUnread) {
      const items = unreadItems(chatList?.data, { nameOf: (c) => getConversationDisplayName(c, userProfile?.id), color: colorOf("runly.chat") });
      const at = top.findIndex((sec) => sec.id === "intents") + 1;
      top.splice(at, 0, items.length
        ? { id: "unread", title: "Sin leer", items }
        : { id: "unread", title: "Sin leer", items: [{ key: "unread:none", kind: "intent", title: "No tienes mensajes sin leer", subtitle: "Abrir mensajes · Chat", keywords: [], icon: "CheckCheck", color: colorOf("runly.chat"), action: { type: "open", moduleKey: "runly.chat", path: "/chat/inbox" }, text: "", target: null, blocked: false }] });
    }
    let found = withPeopleActions(base.sections, { chatAvailable: hasModule("runly.chat"), color: colorOf("runly.chat") });
    found = mergeContentResults(found, content.data, { color: colorOf("runly.files") });
    if (natural) {
      const generic = new Set(["modules", "pages", "settings", "commands", "actions", "search:help", "assistant", "intents", "drafts"]);
      const all = [...extras.bottom, ...top.filter((sec) => !generic.has(sec.id)), ...extras.top, ...found.filter((sec) => !generic.has(sec.id))];
      return { sections: all, flat: all.flatMap((sec) => sec.items) };
    }
    const all = [...top, ...extras.top, ...found, ...(universal?.bottom ?? []), ...extras.bottom];
    return { sections: all, flat: all.flatMap((sec) => sec.items) };
  }, [active, availableModules, contextModule, commands, text, mode, recents, isOnline, response, loading, searchText, miraiAvailable, scope.moduleKey, scope.canWiden, scope.label, searchActive, inConversation, universal, plan.moduleKey, wantUnread, chatList, userProfile?.id, content.data]);

  const searching = searchActive && loading;
  const showEmpty = searchActive && !loading && !error && flat.length === 0 && isReallyEmpty(response);

  // Runs a result. Returns "keep" when the surface must stay open (widen /
  // suggestion fills the query), "done" otherwise.
  function runItem(item, { navigate, setQuery }) {
    if (!item || item.blocked) return "keep";
    if (item.kind === "widen") {
      // With an "@Módulo" chip, widening means removing the chip.
      if (scopeKey) setScopeKey(null);
      else setWidened(true);
      return "keep";
    }
    if (item.kind === "suggestion" && !item.target) {
      setQuery(item.text);
      return "keep";
    }
    if (item.kind === "command") {
      runCommand(item.command);
      return "done";
    }
    if (item.kind === "scope") {
      setScopeKey(item.scopeKey);
      setWidened(false);
      setQuery(item.text ?? "");
      return "keep";
    }
    if (item.kind === "costume") {
      if (item.play) setPlaying(true);
      else if (item.color) setColoring(true);
      else if (item.random) { setCostume(randomCostume()); toast("MirAI estrenó look."); }
      else { setCostume(item.costume ?? {}); toast("MirAI estrenó look."); }
      return "done";
    }
    if (item.kind === "query") {
      analytics?.onQuery?.(item.query, item.text);
      return "done";
    }
    if (item.kind === "mirai-ask") {
      navigate(`/app/home?ask=${encodeURIComponent(item.text.slice(0, 500))}`);
      return "done";
    }
    if (item.kind === "intent") {
      performIntent(item, { navigate, modules: availableModules, token });
      return "done";
    }
    const recent = toRecent(item);
    if (recent) {
      const next = pushRecent(recents, recent);
      setRecents(next);
      saveRecents(next);
    }
    if (item.run) item.run({ navigate });
    else navigate(item.target);
    return "done";
  }

  return {
    sections,
    flat,
    mode,
    modeMeta,
    trimmedQuery,
    scope,
    scopeModule,
    clearScope: () => setScopeKey(null),
    widened,
    setWidened,
    notice: fallbackNotice(response, scope.label),
    searching,
    searchingContent: contentActive && content.loading && !loading,
    error,
    retry,
    showEmpty,
    miraiAvailable,
    homeSources,
    runItem,
  };
}
