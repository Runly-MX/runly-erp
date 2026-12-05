import { LayoutGrid, Menu, Search } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { Breadcrumbs } from "./Breadcrumbs";
import { useCommandStore } from "../stores/command";
import { useHomeComposerRoute } from "../hooks/useHomeComposerRoute";
import { ThemeToggle } from "./ThemeToggle";
import { CompanySwitcher } from "./CompanySwitcher";
import { ConflictResolutionDialog, SyncStatusPopover } from "@runly/ui";
import { NotificationBell } from "./NotificationBell";
import { HelpButton } from "./HelpButton";
import { UserMenu } from "./UserMenu";
import { ATTENTION_STATUSES, findResource, hasPermission, useOfflineStore, usePendingMutations } from "@runly/offline";

export function Topbar({
  onLauncherOpen,
  onMobileMenuToggle,
  onModuleMenuToggle,
  networkBusy = false,
  activeModuleKey = null,
  canInstall = false,
  manualInstallReady = false,
  onInstall,
}) {
  const { session, userProfile } = useAuth();
  const { openCommand } = useCommandStore();
  // On the new Home's Inicio the composer is the search: no second search box.
  // Derived from route + "app.view", so it is right on the first paint (H1.1).
  const homeComposer = useHomeComposerRoute();
  const navigate = useNavigate();
  const token = session?.access_token;
  const isOnline     = useOfflineStore((s) => s.isOnline);
  const pendingCount = useOfflineStore((s) => s.pendingCount);
  const isSyncing    = useOfflineStore((s) => s.isSyncing);
  const lastSyncAt   = useOfflineStore((s) => s.lastSyncAt);
  const syncError    = useOfflineStore((s) => s.syncError);
  const reconnect    = useOfflineStore((s) => s.reconnect);
  const syncNow      = useOfflineStore((s) => s.syncNow);
  const attentionCount = useOfflineStore((s) => s.attentionCount);
  const pullIncomplete = useOfflineStore((s) => s.pullIncomplete);
  const retryMutation  = useOfflineStore((s) => s.retryMutation);
  const attentionItems = usePendingMutations({ statuses: ATTENTION_STATUSES, enabled: attentionCount > 0 });
  const connectivity    = useOfflineStore((s) => s.connectivity);
  const getConflict     = useOfflineStore((s) => s.getConflict);
  const resolveConflict = useOfflineStore((s) => s.resolveConflict);
  const discardMutation = useOfflineStore((s) => s.discardMutation);
  const [conflict, setConflict] = useState(null);
  const [resolving, setResolving] = useState(false);
  const conflictResource = conflict ? findResource(conflict.moduleKey, conflict.entityType) : null;
  const canApplyMine = Boolean(conflictResource && hasPermission({ userProfile }, `${conflictResource.permission}.update`));

  async function openConflict(mutationId) {
    const found = await getConflict?.(mutationId);
    if (found) setConflict(found);
  }
  async function resolve(action) {
    setResolving(true);
    try {
      await resolveConflict(conflict.id, action);
      setConflict(null);
    } finally {
      setResolving(false);
    }
  }
  const canReadNotifications = Boolean(
    userProfile?.isAdmin ||
    (userProfile?.permissions ?? []).includes("notifications.read"),
  );
  const canReadChat = Boolean(
    userProfile?.isAdmin ||
    (userProfile?.permissions ?? []).includes("chat.conversations.read"),
  );
  const canReadActivity = Boolean(
    userProfile?.isAdmin ||
    (userProfile?.permissions ?? []).includes("activity.read"),
  );

  function handleNotificationNavigate(href) {
    if (!href) return;
    if (/^https?:\/\//i.test(href)) {
      window.open(href, "_blank", "noopener,noreferrer");
      return;
    }
    // Links stored in activity/notification records omit the /app prefix
    const resolved = href.startsWith("/m/") ? `/app${href}` : href;
    navigate(resolved);
  }

  return (
    <header className="fixed top-0 left-0 right-0 z-50 h-topbar safe-top glass dark:bg-[rgba(10,17,38,0.88)] border-b border-[hsl(var(--border))] flex flex-col justify-end">
      <div className="h-14 grid grid-cols-[auto_1fr_auto] items-center px-4 gap-2">
        {/* Left section */}
        <div className="flex items-center gap-1.5 min-w-0">
          {/* Fullscreen module menu trigger — always visible on all breakpoints */}
          {onModuleMenuToggle && (
            <button type="button"
              className="h-9 w-9 flex items-center justify-center rounded-lg text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] transition-colors duration-150 cursor-pointer"
              onClick={onModuleMenuToggle}
              aria-label="Abrir navegacion del modulo"
            >
              <Menu size={18} />
            </button>
          )}
          {/* Mobile hamburger — only shown when a regular sidebar is active */}
          {onMobileMenuToggle && !onModuleMenuToggle && (
            <button type="button"
              className="lg:hidden h-9 w-9 flex items-center justify-center rounded-lg text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] transition-colors duration-150 cursor-pointer"
              onClick={onMobileMenuToggle}
              aria-label="Abrir menu"
            >
              <Menu size={18} />
            </button>
          )}

          {/* Logo mark — click to go home */}
          <button type="button"
            onClick={() => navigate("/app/home")}
            title="Inicio"
            className="h-8 w-8 rounded-xl flex items-center justify-center shrink-0 cursor-pointer transition-opacity duration-150 hover:opacity-80 overflow-hidden"
          >
            <img
              src="/runly/runly-isotipo-light-sm.png"
              alt="Runly ERP"
              className="w-full h-full object-contain dark:hidden"
              draggable={false}
            />
            <img
              src="/runly/runly-isotipo-dark-sm.png"
              alt="Runly ERP"
              className="hidden w-full h-full object-contain dark:block"
              draggable={false}
            />
          </button>

          {/* App launcher */}
          <button type="button"
            onClick={onLauncherOpen}
            title="Aplicaciones (Ctrl+.)"
            className="h-9 w-9 flex items-center justify-center rounded-lg text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] transition-colors duration-150 cursor-pointer"
          >
            <LayoutGrid size={16} />
          </button>

          {/* Breadcrumb */}
          <Breadcrumbs />
        </div>

        {/* Center section: command-palette bar. Lives in the grid's middle
            `1fr` column, which only ever spans the space left over between
            the left and right clusters — unlike the old `absolute
            left-1/2` centering (relative to the full header width, ignoring
            both siblings), it can never overlap the right cluster when that
            cluster gets wide (company switcher + sync status + bell icons +
            user menu, all at once around the lg breakpoint). `min-w-0` lets
            the column shrink below the button's own width instead of
            forcing an overflow, and `max-w-full` on the button lets it
            actually shrink to fit. `invisible` (not `hidden`) below lg so
            the grid keeps 3 columns at every breakpoint — `hidden` removes
            the element from grid auto-placement entirely, which would push
            the right cluster into this middle column instead of column 3. */}
        <div aria-hidden={homeComposer || undefined} className={`flex items-center justify-center min-w-0 px-2 invisible opacity-0 transition-[opacity,visibility] duration-200 ease-out ${homeComposer ? "" : "lg:visible lg:opacity-100"}`}>
          <button type="button"
            onClick={openCommand}
            className="flex h-9 w-64 max-w-full items-center gap-2 px-3 rounded-xl glass-subtle hover:brightness-105 border border-[hsl(var(--border))] text-[hsl(var(--muted-foreground))] transition-all duration-150 cursor-pointer"
          >
            <Search size={13} className="shrink-0" />
            <span className="flex-1 min-w-0 truncate text-xs text-left">
              Buscar o ejecutar...
            </span>
            <kbd className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[hsl(var(--border))] text-[10px] font-mono text-[hsl(var(--muted-foreground))] leading-none shrink-0">
              Ctrl+K
            </kbd>
          </button>
        </div>

        {/* Right section */}
        <div className="flex items-center gap-1 justify-self-end min-w-0">
          {/* Command-palette trigger (icon) — below lg only; the full centred
              bar takes over at lg+. */}
          <button type="button"
            onClick={openCommand}
            aria-label="Buscar o ejecutar"
            title="Buscar o ejecutar (Ctrl+K)"
            className={`${homeComposer ? "hidden" : "lg:hidden"} h-9 w-9 flex items-center justify-center rounded-lg text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] hover:bg-[hsl(var(--muted))] transition-colors duration-150 cursor-pointer`}
          >
            <Search size={16} />
          </button>
          <SyncStatusPopover
            isOnline={isOnline}
            isSyncing={isSyncing}
            lastSyncAt={lastSyncAt}
            pendingCount={pendingCount}
            attentionCount={attentionCount}
            attentionItems={attentionItems}
            pullIncomplete={pullIncomplete}
            syncError={syncError}
            networkBusy={networkBusy}
            onReconnect={reconnect ?? undefined}
            onSyncNow={syncNow ?? undefined}
            onRetryItem={retryMutation ?? undefined}
            connectivity={connectivity}
            onResolveItem={getConflict ? openConflict : undefined}
            onDiscardItem={discardMutation ?? undefined}
          />
          <ConflictResolutionDialog
            open={Boolean(conflict)}
            onOpenChange={(next) => { if (!next) setConflict(null); }}
            conflict={conflict}
            canApplyMine={canApplyMine}
            busy={resolving}
            onKeepServer={() => resolve("keep-server")}
            onApplyMine={() => resolve("apply-mine")}
          />
          {token && (
            <span className="hidden md:contents">
              <CompanySwitcher />
            </span>
          )}
          {/* ThemeToggle — hidden on mobile, accessible via UserMenu */}
          <span className="hidden sm:contents">
            <ThemeToggle />
          </span>
          {token && canReadNotifications && (
            <NotificationBell
              token={token}
              onNavigate={handleNotificationNavigate}
              onSeeAll={() => navigate("/app/m/runly.notifications")}
            />
          )}
          {token && <HelpButton />}
          {/* Chat + Activity + "instalar modulo" live only in UserMenu now, at
              every breakpoint — three more always-on icons crowding this
              cluster on top of sync/company/notifications/theme/help, which
              is what was colliding with the centered search bar around the
              lg breakpoint. See UserMenu.jsx. */}
          <UserMenu
            activeModuleKey={activeModuleKey}
            canInstall={canInstall}
            manualInstallReady={manualInstallReady}
            onInstall={onInstall}
            canReadActivity={canReadActivity}
            onActivityOpen={() => navigate("/app/m/runly.activity")}
            canReadChat={canReadChat}
            onChatOpen={() => navigate("/app/m/runly.chat/chat/inbox")}
          />
        </div>
      </div>
    </header>
  );
}
