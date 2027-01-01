import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { findModuleByKey, getLegacyModuleKey } from '@runly/core';
import { useEffect, useMemo, useState, useCallback, lazy, Suspense } from "react";
import { useIsFetching, useIsMutating, useQuery, useQueryClient } from "@tanstack/react-query";
import PosRail from '../modules/runly.pos/components/PosRail.jsx'
import { ModuleSidebar, BrandFooter, OfflineDataNotice, setHostFetch, useKeyboardViewport } from "@runly/ui";
import { OfflineProvider, instanceFetch, useOfflineStore } from "@runly/offline";
import { LogOut } from "lucide-react";
import { useThemeStore } from "../stores/theme";
import { useLauncherStore } from "../stores/launcher";
import { Topbar } from "../components/Topbar";
import { enableCallSounds } from "../modules/runly.chat/calls/callSounds.js";
import { CompanyDeletionBanner } from "../company/CompanyDeletionPanel.jsx";
import { AppLauncher } from "../components/AppLauncher";
import { CommandPalette } from "../components/CommandPalette";
import { MiraiGameHost } from "../components/MiraiGameHost";
import { useRuntimeModules } from "./useRuntimeModules";
import { getLayoutMode, matchesFullscreenPath } from "../lib/runtimeModules";
import { ModuleBundleLoader } from '../shell/ModuleBundleLoader.jsx'
import { getApiUrl } from "../lib/runtimeConfig.js";
import { RUNLY_EDITION_NAME } from "../lib/appConfig.js";
import { useAuth } from "../auth/AuthProvider";
import { useActiveCompany } from '../company/ActiveCompanyProvider';
import { usePwaManifest } from "../hooks/usePwaManifest.js";
import { usePwaInstall } from "../hooks/usePwaInstall.js";
import { usePushAutoSubscribe } from "../hooks/usePushAutoSubscribe.js";
import { runly } from '../lib/runly.js'
import { FloatingChatHub } from '../modules/runly.chat/components/FloatingChatHub.jsx'
import { QuickNotesWidget } from '../modules/runly.notes/quick/QuickNotesWidget.jsx'
import { ChatQuickActionsHost } from '../modules/runly.chat/components/ChatQuickActionsHost.jsx'
import { CornerMenu } from '../components/CornerMenu.jsx'
import { MODULE_SIDEBAR_SLOTS } from './sidebar-slots.js'
import { useModuleNavBadges } from './useModuleNavBadges.js'
import { useServiceWorkerNotifications } from './useServiceWorkerNotifications.js'
import { useHelpTip } from './useHelpTip.js'
import { useSiteSidebarModule } from '../modules/runly.website/lib/siteSections.js'
import { RecordConnectionsButton } from '../shell/connections/RecordConnectionsButton.jsx'
import { useTrashProviders, withTrashNavigation } from '../shell/trash/useTrashProviders.js'
import { getShellViewportStyle } from './shellViewport.js'

const MiraiSidebarHost = lazy(() =>
  import("../modules/runly.chat/components/MiraiSidebarHost.jsx").then((m) => ({ default: m.MiraiSidebarHost })),
);

const POS_ACTIONS = [{ id: "exit", label: "Volver a Runly", short: "Salir", icon: LogOut, to: "/app/home", pinned: true }];
const SIDEBAR_COLLAPSED_STORAGE_KEY = "atlas:v1:sidebar-collapsed";

function getSidebarCollapsed() {
  try {
    return JSON.parse(localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)) ?? false;
  } catch {
    return false;
  }
}

function persistSidebarCollapsed(val) {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, JSON.stringify(val));
  } catch {}
}

// Skeleton shown while moduleMap is still loading on a module route
function SidebarSkeleton({ collapsed }) {
  return (
    <aside
      className={[
        "hidden lg:flex flex-col shrink-0 bg-[hsl(var(--surface-2))] border-r border-[hsl(var(--border))]",
        "h-[calc(100dvh-3.5rem)]",
        collapsed ? "w-14" : "w-60",
        "transition-[width] duration-300",
      ].join(" ")}
    >
      {/* Module header skeleton */}
      <div className="flex items-center gap-3 border-b border-[hsl(var(--border))] h-14 px-3 shrink-0">
        <div className="h-8 w-8 rounded-lg bg-[hsl(var(--muted))] animate-pulse shrink-0" />
        {!collapsed && (
          <div className="flex-1 space-y-1.5">
            <div className="h-3 w-20 rounded bg-[hsl(var(--muted))] animate-pulse" />
            <div className="h-2.5 w-12 rounded bg-[hsl(var(--muted))] animate-pulse opacity-60" />
          </div>
        )}
      </div>
      {/* Nav item skeletons */}
      <nav className="flex-1 overflow-hidden p-2 space-y-1">
        {Array.from({ length: 5 }).map((_, i) => (
          <div
            key={i}
            className={[
              "flex items-center gap-3 rounded-xl px-3 h-9",
              collapsed ? "justify-center px-0" : "",
            ].join(" ")}
          >
            <div className="h-4 w-4 rounded bg-[hsl(var(--muted))] animate-pulse shrink-0" />
            {!collapsed && (
              <div
                className="h-3 rounded bg-[hsl(var(--muted))] animate-pulse"
                style={{ width: `${[60, 80, 50, 70, 55][i]}%` }}
              />
            )}
          </div>
        ))}
      </nav>
    </aside>
  );
}

// Isolates useIsFetching/useIsMutating from RunlyApp's own render. Both
// hooks re-render their subscriber on EVERY query fetch/mutation state
// transition ANYWHERE in the app — with the realtime revision channels
// polling every 10s, notifications every 30s, memberships every 15s, etc.,
// that's near-continuous. RunlyApp renders <Outlet/> (the entire active
// screen) directly in its own body, so subscribing to these hooks there
// forced the whole visible page to re-render on every poll tick, which is
// what kept re-triggering the glass-shell backdrop-filter flicker across
// every screen no matter what else got fixed — the re-render source itself
// was never inside any individual screen. Moving the subscription to this
// sibling of <Outlet/> means only the topbar's sync indicator re-renders on
// each tick, not the page content. See the "glassic flicker" bug report.
function TopbarWithNetworkStatus(props) {
  const isFetching = useIsFetching();
  const isMutating = useIsMutating();
  const networkBusy = isFetching > 0 || isMutating > 0;
  return <Topbar {...props} networkBusy={networkBusy} />;
}

// Blueprint tables fetch through the same instance-aware fetch as the SDK (local reads offline, F01-B).
setHostFetch(instanceFetch);

// Own subscription, same reason as TopbarWithNetworkStatus: connectivity changes must not re-render the page.
function OfflineNoticeBar() {
  const connectivity = useOfflineStore((s) => s.connectivity);
  const localRead = useOfflineStore((s) => s.localRead);
  return <OfflineDataNotice connectivity={connectivity} localRead={localRead} />;
}

export function RunlyApp() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session, userProfile } = useAuth();
  const { activeCompanyId } = useActiveCompany();
  const { openLauncher } = useLauncherStore();

  const { data: instanceConfigData } = useQuery({
    queryKey: ['instance-config'],
    queryFn: () => runly.instanceConfig.get(session?.access_token),
    enabled: Boolean(session?.access_token),
    staleTime: 10 * 60 * 1000,
  })

  useEffect(() => {
    const name = instanceConfigData?.data?.instanceName
    document.title = name ? `${name} — Runly ERP` : 'Runly ERP'
  }, [instanceConfigData?.data?.instanceName])
  const { moduleMap, isPending: modulesLoading } = useRuntimeModules();
  const apiBaseUrl = getApiUrl();
  const handleTransportReady = useCallback((t) => runly.setOfflineTransport(t), [])

  // Module key derived directly from URL — available even before moduleMap loads
  const moduleKeyFromPath = useMemo(() => {
    const match = location.pathname.match(/^\/app\/m\/([^/]+)/);
    return match ? match[1] : null;
  }, [location.pathname]);

  // Resolved module — null while moduleMap is still loading
  const activeModule = useMemo(
    () =>
      moduleKeyFromPath ? (findModuleByKey(moduleMap, moduleKeyFromPath) ?? null) : null,
    [moduleKeyFromPath, moduleMap],
  );

  const isHome =
    location.pathname === "/app/home" ||
    location.pathname === "/app" ||
    location.pathname === "/app/";

  const [collapsed, setCollapsed] = useState(getSidebarCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarOverlayOpen, setSidebarOverlayOpen] = useState(false);

  function toggleCollapsed() {
    const next = !collapsed;
    setCollapsed(next);
    persistSidebarCollapsed(next);
  }

  // Auto-close mobile drawer and sidebar overlay on route change
  useEffect(() => {
    setMobileOpen(false);
    setSidebarOverlayOpen(false);
  }, [location.pathname]);

  // Restore dark mode preference on mount
  useEffect(() => {
    useThemeStore.getState().init();
  }, []);

  useServiceWorkerNotifications({ navigate, queryClient });

  const layoutMode = getLayoutMode(activeModule);

  // Normalize the current sub-path for fullscreen matching
  const normalizedSubPath = useMemo(() => {
    if (!moduleKeyFromPath) return null;
    const prefix = `/app/m/${moduleKeyFromPath}`;
    const full = location.pathname;
    if (full === prefix) return "/";
    if (full.startsWith(`${prefix}/`)) return full.slice(prefix.length);
    return null;
  }, [location.pathname, moduleKeyFromPath]);

  // True when the active route is declared fullscreen in the manifest
  // The Builder workspace (/module-builder/:id) is always fullscreen: it has its own section navigation.
  const isFullscreen = useMemo(
    () => matchesFullscreenPath(activeModule, normalizedSubPath) || (activeModule?.key === 'runly.core' && /^\/module-builder\/[^/]+/.test(normalizedSubPath ?? '')),
    [activeModule, normalizedSubPath],
  );

  const pwaModuleKey = activeModule?.key ?? (modulesLoading ? null : moduleKeyFromPath);
  usePwaManifest(pwaModuleKey, activeModule);
  const { canInstall, install, manualInstallReady } =
    usePwaInstall(pwaModuleKey);
  usePushAutoSubscribe();
  useEffect(() => { enableCallSounds(); }, []);

  const showSidebar =
    !isFullscreen &&
    Boolean(moduleKeyFromPath) &&
    !isHome &&
    (activeModule
      ? layoutMode === "default" && (activeModule?.navigation?.length ?? 0) > 0
      : true);
  const sidebarLoading = showSidebar && modulesLoading && !activeModule;

  const sidebarSlot = useMemo(() => {
    if (!activeModule) return null
    const Slot = MODULE_SIDEBAR_SLOTS[activeModule.key] ?? MODULE_SIDEBAR_SLOTS[getLegacyModuleKey(activeModule.key)]
    return Slot ? <Slot /> : null
  }, [activeModule?.key])
  // A slot component may set `placement = 'top'` (above the nav items).
  const sidebarSlotPlacement = activeModule
    ? (MODULE_SIDEBAR_SLOTS[activeModule.key] ?? MODULE_SIDEBAR_SLOTS[getLegacyModuleKey(activeModule.key)])?.placement ?? 'bottom'
    : 'bottom'

  const navBadges = useModuleNavBadges(activeModule?.key)
  // Shell-added "Desactivados" entry for modules with deactivated-record support.
  const trashProviders = useTrashProviders(activeModule?.key).data
  const navModule = useSiteSidebarModule(activeModule, location.pathname, location.search)
  const sidebarModule = useMemo(() => (navModule === activeModule ? withTrashNavigation(navModule, trashProviders) : navModule), [navModule, activeModule, trashProviders])
  const helpTip = useHelpTip()
  // While the on-screen keyboard is up, pin the shell to the visible area
  // (above the keyboard AND the iOS/Android suggestion/AutoFill bar). Without
  // it iOS only pans until the focused field shows, so whatever sits below it
  // (the chat composer's send button) stays hidden behind that bar.
  const keyboard = useKeyboardViewport()
  const shellViewportStyle = getShellViewportStyle(keyboard)
  // The POS brings its own frame (rail, own bars): no ERP top bar, side menu or floating widgets over the counter.
  const isPos = (activeModule?.key ?? moduleKeyFromPath) === 'runly.pos'
  const showFooter = !((getLegacyModuleKey(activeModule?.key ?? moduleKeyFromPath) === 'runly.chat' && isFullscreen) || isPos) && !keyboard.open

  return (
    <OfflineProvider apiBaseUrl={apiBaseUrl} onTransportReady={handleTransportReady}
      session={{ accessToken: session?.access_token, companyId: activeCompanyId, userProfile }}>
      <ModuleBundleLoader>
        {/* fixed to the top/left/right edges (pins the shell to the real PWA
            viewport on iOS/Android standalone, where a plain h-dvh block could
            leave a blank band of body background at the bottom), but ALSO given
            an explicit h-dvh: without it the height is derived from inset:0
            against the non-shrinking layout viewport, so on mobile browsers the
            shell out-grows the visible area (whole-page rubber-band that drags
            the fixed Topbar) and the h-full percentage chain below stops
            resolving in WebKit (full-height module screens — notes/chat/pfm —
            fall back to content height and make <main> double-scroll).
            With height set, `bottom:0` is ignored as over-constrained. */}
        <div
          className="app-shell-root fixed inset-x-0 top-0 h-dvh overflow-hidden bg-[hsl(var(--background))] text-[hsl(var(--foreground))]"
          style={shellViewportStyle}
          data-shell-footer={showFooter ? 'true' : 'false'}
        >
      {!isPos && <TopbarWithNetworkStatus
        onLauncherOpen={openLauncher}
        onMobileMenuToggle={showSidebar ? () => setMobileOpen((o) => !o) : undefined}
        onModuleMenuToggle={
          isFullscreen && activeModule
            ? () => setSidebarOverlayOpen((o) => !o)
            : undefined
        }
        activeModuleKey={activeModule?.key ?? moduleKeyFromPath}
        canInstall={canInstall}
        manualInstallReady={manualInstallReady}
        onInstall={install}
      />}

      {/* Mobile backdrop */}
      {showSidebar && !isPos && mobileOpen && (
        <button
          type="button"
          aria-label="Cerrar menú lateral"
          className="fixed inset-0 z-30 border-0 bg-black/50 p-0 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Body: sidebar + scrollable main, fills viewport below the topbar */}
      <div className={isPos ? "flex h-full flex-col pt-[var(--sat,0px)]" : "flex flex-col h-full pt-topbar"}>
        <OfflineNoticeBar />
        <div className={isPos ? "flex min-h-0 flex-1 flex-col-reverse md:flex-row" : "flex flex-1 min-h-0"}>
          {isPos && <PosRail modules={[sidebarModule]} loading={modulesLoading} actions={POS_ACTIONS} />}
          {showSidebar && !isPos &&
            (sidebarLoading ? (
              <SidebarSkeleton collapsed={collapsed} />
            ) : (
              <ModuleSidebar
                key={activeModule?.key}
                module={sidebarModule}
                currentPath={navModule?.activePath ?? location.pathname}
                onNavigate={(path) => navigate(path)}
                collapsed={collapsed}
                onCollapse={toggleCollapsed}
                mobileOpen={mobileOpen}
                sidebarSlot={sidebarSlot}
                sidebarSlotPlacement={sidebarSlotPlacement}
                navBadges={navBadges}
                onMobileClose={() => setMobileOpen(false)}
                canInstall={canInstall}
                onInstall={install}
                editionName={RUNLY_EDITION_NAME}
              />
            ))}

          <div className="flex flex-col flex-1 min-w-0 min-h-0">
            {/* min-h-0 is load-bearing: without it this flex-1 item's implicit
                min-height:auto lets it grow past its track when a child is a
                full-height flex layout (chat/notes), so `h-full` further down
                resolves against a too-tall <main> and a strip of shell
                background shows below the content (e.g. under the chat
                composer). */}
            {/* MirAI docks next to <main> (below the top bar); <main> stays the
                page scroll container. */}
            <CompanyDeletionBanner />
            <div className="flex flex-1 min-h-0 min-w-0">
              <div className="relative flex flex-1 min-w-0 min-h-0">
                <main className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-clip scrollbar-gutter-stable">
                  <Outlet />
                </main>
                <RecordConnectionsButton />
              </div>
              <Suspense fallback={null}>
                <MiraiSidebarHost />
              </Suspense>
            </div>
            {showFooter && (
              <BrandFooter
                // Room for the docked chat bubble at the right end.
                className="hidden lg:flex [@media(pointer:fine)]:pr-[4.5rem]"
                editionName={RUNLY_EDITION_NAME}
                tip={helpTip}
                activeModuleKey={activeModule?.key ?? moduleKeyFromPath}
              />
            )}
          </div>
        </div>
      </div>

      {/* Fullscreen mode: sidebar overlay (trigger is in the Topbar) */}
      {isFullscreen && activeModule && !isPos && (
        <>
          {/* Backdrop */}
          {sidebarOverlayOpen && (
            <button
              type="button"
              aria-label="Cerrar menú del módulo"
              className="fixed inset-0 z-30 border-0 bg-black/25 p-0 backdrop-blur-[1px]"
              onClick={() => setSidebarOverlayOpen(false)}
            />
          )}

          {/* Slide-in sidebar panel.
              contained={true} makes ModuleSidebar fill this container (h-full w-full)
              instead of using fixed positioning — keeps a single shadow source and
              lets overflow-hidden clip content correctly. */}
          <aside
            className={[
              "fixed left-0 bottom-0 z-50 w-72 overflow-hidden",
              "shadow-[4px_0_24px_rgba(0,0,0,0.12)]",
              "transition-transform duration-200 ease-out",
              sidebarOverlayOpen ? "translate-x-0" : "-translate-x-full pointer-events-none",
            ].join(" ")}
            style={{ top: "calc(var(--topbar-height, 3.5rem) + var(--sat))", bottom: 'var(--shell-bottom-inset, var(--sab))' }}
          >
            <ModuleSidebar
              module={sidebarModule}
              currentPath={navModule?.activePath ?? location.pathname}
              onNavigate={(path) => {
                navigate(path);
                setSidebarOverlayOpen(false);
              }}
              collapsed={false}
              onCollapse={() => setSidebarOverlayOpen(false)}
              contained={true}
              mobileOpen={true}
              sidebarSlot={sidebarSlot}
              sidebarSlotPlacement={sidebarSlotPlacement}
              onMobileClose={() => setSidebarOverlayOpen(false)}
              canInstall={canInstall}
              onInstall={install}
              editionName={RUNLY_EDITION_NAME}
            />
          </aside>
        </>
      )}

        <AppLauncher />
        <CommandPalette activeModule={activeModule} />
        <MiraiGameHost />
        <ChatQuickActionsHost />
        {/* Floating widgets never cover the POS counter, kitchen or tables. */}
        {!isPos && <FloatingChatHub hasFooter={showFooter} />}
        {!isPos && <QuickNotesWidget />}
        {!isPos && <CornerMenu />}
      </div>
      </ModuleBundleLoader>
    </OfflineProvider>
  );
}
