// The one resolver behind Ctrl+K (CommandPalette) and the Home composer: local
// modules/pages/actions/commands, prefix modes ("/", "@", ">", "#", "?"), the
// permission-gated global search (GET /search) and the palette recents.
// Each surface owns its input, keyboard handling and layout; this owns results.
import { useMemo, useState } from "react";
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
import { useThemeStore } from "../stores/theme";
import { useChatFloatStore } from "../modules/runly.chat/store/chatFloatStore";
import { useMiraiStatus } from "../modules/runly.chat/hooks/useMirAI";
import { openMiraiSidebar } from "../modules/runly.chat/lib/miraiPageContext";
import { isMiraiTabHidden, setMiraiTabHidden, useMiraiTabHidden } from "../modules/runly.chat/lib/miraiTabPreference";
import { buildUniversal } from "./universal/universalItems";
import { performIntent } from "./universal/performIntent";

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
  } else if (id === "theme") useThemeStore.getState().toggle();
  else if (id === "fullscreen") {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => toast.error("El navegador no permitió la pantalla completa."));
  } else if (id === "copy-link") {
    navigator.clipboard?.writeText(window.location.href).then(() => toast.success("Enlace copiado."), () => toast.error("No se pudo copiar el enlace."));
  } else if (id === "reload") window.location.reload();
}

export function useCommandEngine({ query, active, activeModule = null }) {
  const { availableModules } = useRuntimeModules();
  const isOnline = useOfflineStore((s) => s.isOnline);
  const { session } = useAuth();
  const token = session?.access_token;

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
  const universal = useMemo(
    () => (active ? buildUniversal({ mode, text, modules: availableModules, miraiAvailable, scopeKey }) : null),
    [active, mode, text, availableModules, miraiAvailable, scopeKey],
  );
  const plan = universal?.search ?? { text, moduleKey: null, sources: null, skip: true };
  const scope = plan.moduleKey && !scopeModule
    ? { ...resolveSearchScope(availableModules.find((m) => m.key === plan.moduleKey) ?? null, false), canWiden: false }
    : resolveSearchScope(contextModule, widened);
  const searchText = plan.text.trim();
  const searchActive = active && isOnline && !plan.skip && !isLocalMode(mode) && searchText.length >= SEARCH_MIN_LENGTH;
  const { response, loading, error, retry } = useCommandSearch({ enabled: searchActive, query: searchText, moduleKey: scope.moduleKey, sources: plan.sources, token });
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
    });
    const extras = buildSearchExtras({ scope, response, searching: searchActive });
    const all = [...(universal?.top ?? []), ...extras.top, ...base.sections, ...(universal?.bottom ?? []), ...extras.bottom];
    return { sections: all, flat: all.flatMap((sec) => sec.items) };
  }, [active, availableModules, contextModule, commands, text, mode, recents, isOnline, response, scope.moduleKey, scope.canWiden, scope.label, searchActive, universal, plan.moduleKey]);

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
    if (item.kind === "intent") {
      performIntent(item, { navigate, modules: availableModules });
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
    error,
    retry,
    showEmpty,
    miraiAvailable,
    runItem,
  };
}
