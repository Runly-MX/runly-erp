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
  const scope = resolveSearchScope(activeModule, widened);
  const { mode, text } = useMemo(() => parseQuery(query), [query]);
  const modeMeta = mode ? PALETTE_MODES[mode] : null;
  const trimmedQuery = text.trim();
  const searchActive = active && isOnline && !isLocalMode(mode) && trimmedQuery.length >= SEARCH_MIN_LENGTH;
  const { response, loading, error, retry } = useCommandSearch({ enabled: searchActive, query: text, moduleKey: scope.moduleKey, token });
  const [recents, setRecents] = useState(() => loadRecents());
  const isDark = useThemeStore((s) => s.isDark);
  const chatHidden = useChatFloatStore((s) => s.hidden);
  const miraiTabHidden = useMiraiTabHidden();
  const { data: miraiStatus } = useMiraiStatus();
  const miraiAvailable = Boolean(miraiStatus?.available) && miraiStatus?.forbidden !== true;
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
      activeModule,
      query: text,
      isOnline,
      offlineModuleKeys: OFFLINE_MODULES,
      searchGroups: filterGroupsForMode(orderGroups(response?.groups ?? [], scope.moduleKey), mode),
      mode,
      recents,
      commands,
      quickActions: QUICK_ACTIONS,
    });
    const extras = buildSearchExtras({ scope, response, searching: searchActive });
    const all = [...extras.top, ...base.sections, ...extras.bottom];
    return { sections: all, flat: all.flatMap((sec) => sec.items) };
  }, [active, availableModules, activeModule, commands, text, mode, recents, isOnline, response, scope.moduleKey, scope.canWiden, scope.label, searchActive]);

  const searching = searchActive && loading;
  const showEmpty = searchActive && !loading && !error && flat.length === 0 && isReallyEmpty(response);

  // Runs a result. Returns "keep" when the surface must stay open (widen /
  // suggestion fills the query), "done" otherwise.
  function runItem(item, { navigate, setQuery }) {
    if (!item || item.blocked) return "keep";
    if (item.kind === "widen") {
      setWidened(true);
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
