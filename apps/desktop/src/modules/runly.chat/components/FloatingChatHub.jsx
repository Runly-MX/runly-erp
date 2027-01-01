import { invalidateRealtimeQuery } from '../../../lib/realtimeInvalidation.js'
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  MessageSquare, X,
  ExternalLink, Search, Plus,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useRealtimeContext } from "../../../providers/RealtimeProvider";
import { Skeleton, renderMentionText, useSafeAreaInsets, useKeyboardViewport } from "@runly/ui";
import { useChatFloatStore } from "../store/chatFloatStore";
import { useCreateConversation } from "../hooks/useCreateConversation";
import { runly } from "../../../lib/runly";
import { CreateChatModal } from "./CreateChatModal";
import { getConversationDisplayName, getConversationTitleLabel } from "../lib/chatUtils";
import { useAuth } from "../../../auth/AuthProvider";
import { useCan } from "../../../auth/useCan";
import { useGlobalPresence } from "../../../providers/RealtimeProvider";
import { MiniChatWindow, AvatarCircle, getAvatarUrl, getAvatarEmoji } from "./MiniChatWindow";
import { ConversationRowActions } from "./ConversationRowActions";
import { useConversationActionHandler } from "../hooks/useChatConversations";
import { useExternalInbox } from "../hooks/useExternalInbox";
import { ChatPreferencesProvider, useChatPreferences, chatPreferencesStyle } from "../hooks/useChatPreferences";
import { BubbleDropZone } from "../../../components/BubbleDropZone";
import { isInBubbleDropZone } from "../../../lib/bubbleDropZone";
import { floatingChatBounds } from '../lib/floatingChatLayout.js';
import { useShellLayoutStore } from "../../../stores/shellLayout";

function viewportSize() {
  return { width: window.innerWidth, height: window.innerHeight };
}

const BS = 44;     // bubble size px
const FOOTER_H = 48; // BrandFooter height
const DOCK_QUERY = "(min-width: 1024px) and (hover: hover) and (pointer: fine)";
const BM = 16;     // margin from edge px
const GAP = 8;     // gap between elements px

function BubbleAvatar({ avatarUrl, name }) {
  const [err, setErr] = useState(false);
  useEffect(() => { setErr(false); }, [avatarUrl]);
  if (avatarUrl && !err) {
    return (
      <img
        src={avatarUrl}
        alt=""
        className="w-full h-full object-cover"
        onError={() => setErr(true)}
      />
    );
  }
  return <MessageSquare className="h-5 w-5" />;
}

// --- Online user pill ---

function OnlineUserPill({ user, currentUserId, conversations, onOpen }) {
  const [avatarErr, setAvatarErr] = useState(false);
  const { mutateAsync: createConversation } = useCreateConversation();
  const { userProfile, session } = useAuth();
  const token = session?.access_token;

  async function handleClick() {
    // Find existing direct conversation with this user
    const existing = conversations.find(
      (c) =>
        c.type === "direct" &&
        (c.members ?? []).some((m) => m.userId === user.userId),
    );
    if (existing) {
      onOpen(existing);
      return;
    }
    // Create new direct conversation
    try {
      const result = await createConversation({
        type: "direct",
        memberIds: [user.userId],
      });
      if (result?.data) onOpen(result.data);
    } catch {}
  }

  const name = user.displayName ?? "Usuario";
  const avatarUrl = user.avatarUrl ?? null;
  const isCurrentUser = user.userId === currentUserId;
  if (isCurrentUser) return null;

  return (
    <button
      type="button"
      onClick={handleClick}
      title={name}
      className="flex flex-col items-center gap-1 shrink-0 w-14"
    >
      <div className="relative">
        {avatarUrl && !avatarErr ? (
          <img
            src={avatarUrl}
            alt={name}
            className="h-9 w-9 rounded-full object-cover"
            onError={() => setAvatarErr(true)}
          />
        ) : (
          <div
            className="h-9 w-9 rounded-full flex items-center justify-center font-bold text-xs"
            style={{ backgroundColor: "var(--brand-primary)", color: "var(--brand-primary-foreground)" }}
          >
            {name[0]?.toUpperCase() ?? "?"}
          </div>
        )}
        <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-green-500 ring-2 ring-[hsl(var(--card))]" />
      </div>
      <p className="text-[9px] font-medium text-[hsl(var(--foreground))] truncate w-full text-center leading-tight">
        {name.split(" ")[0]}
      </p>
    </button>
  );
}

// --- Conversation picker panel ---

function ConversationPanel({ conversations, externalConversations, isLoading, edge, placement, anchorPx, maxHeightPx, zIndex = 45, currentUserId }) {
  const { openChat, close } = useChatFloatStore();
  const navigate = useNavigate();
  const { onlineUsers, isUserOnline } = useGlobalPresence();
  const isMobile = typeof window !== "undefined" && window.innerWidth < 640;
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [openRowId, setOpenRowId] = useState(null);
  const handleConversationAction = useConversationActionHandler();
  const searchRef = useRef(null);

  const onlineList = useMemo(
    () => Object.values(onlineUsers ?? {}).filter((u) => u.userId !== currentUserId),
    [onlineUsers, currentUserId],
  );

  const filteredConversations = useMemo(() => {
    if (!search.trim()) return conversations;
    const q = search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return conversations.filter((c) => {
      const name = getConversationDisplayName(c, currentUserId).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return name.includes(q) || c.last_message?.body?.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(q);
    });
  }, [conversations, search, currentUserId]);

  const filteredExternal = useMemo(() => {
    if (!search.trim()) return externalConversations;
    const q = search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return externalConversations.filter((c) => {
      const name = (c.guest_name ?? c.guest_email ?? "").normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return name.includes(q) || c.last_message?.body?.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(q) || (c.tracking_code ?? "").normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(q);
    });
  }, [externalConversations, search]);

  function handleSelect(conv) {
    if (isMobile) {
      navigate(`/app/m/runly.chat/chat/inbox/${conv.id}`);
      close();
    } else {
      openChat(conv);
    }
  }

  function handleSelectExternal() {
    navigate("/app/m/runly.chat/chat/external");
    close();
  }

  function handleViewAll() {
    navigate("/app/m/runly.chat/chat/inbox");
    close();
  }

  function handleCreated(conv) {
    if (conv?.id) {
      if (isMobile) {
        navigate(`/app/m/runly.chat/chat/inbox/${conv.id}`);
      } else {
        openChat(conv);
      }
      close();
    }
  }

  const offset = BM + BS + GAP;
  const hasExternal = filteredExternal.length > 0;
  // Anchors adjacent to the bubble on whichever side (above/below it) has
  // more room — previously this always grew upward from the bubble's bottom
  // edge with nothing capping how far that could push it, so a bubble
  // dragged near the top of the screen sent the panel off-screen above the
  // visible viewport instead of flipping to grow downward.
  const anchorStyle = placement === "below"
    ? { top: Math.max(BM, anchorPx) }
    : { bottom: Math.max(BM, anchorPx) };

  return (
    <>
      <div
        style={{ position: "fixed", [edge]: offset, ...anchorStyle, width: 272, zIndex, maxHeight: maxHeightPx }}
        className="rounded-xl shadow-2xl border border-[hsl(var(--border))] bg-[hsl(var(--card))] overflow-hidden flex flex-col"
      >
        {/* Search + new conversation header */}
        <div className="flex items-center gap-1.5 px-2.5 py-2 border-b border-[hsl(var(--border))]">
          <div className="flex-1 flex items-center gap-1.5 bg-[hsl(var(--muted))] rounded-lg px-2 py-1.5">
            <Search className="h-3 w-3 text-[hsl(var(--muted-foreground))] shrink-0" />
            <input
              ref={searchRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar conversacion..."
              className="flex-1 bg-transparent text-[11px] outline-none placeholder:text-[hsl(var(--muted-foreground))] min-w-0"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="shrink-0 text-[hsl(var(--muted-foreground))] hover:text-[hsl(var(--foreground))] touch-manipulation"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            title="Nueva conversación"
            className="shrink-0 h-8 w-8 rounded-lg flex items-center justify-center bg-[var(--brand-primary)] text-[var(--brand-primary-foreground)] hover:opacity-90 transition-opacity touch-manipulation"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        {/* Online users — hidden when searching */}
        {onlineList.length > 0 && !search && (
          <div className="px-3 pt-2.5 pb-2 border-b border-[hsl(var(--border))]">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))] mb-2">
              En linea
            </p>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {onlineList.map((user) => (
                <OnlineUserPill
                  key={user.userId}
                  user={user}
                  currentUserId={currentUserId}
                  conversations={conversations}
                  onOpen={(conv) => { handleSelect(conv); }}
                />
              ))}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto overscroll-contain">
          {/* External conversations section */}
          {hasExternal && (
            <>
              <div className="px-3 py-1.5 sticky top-0 bg-[hsl(var(--card))] border-b border-[hsl(var(--border))]">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">
                    Bandeja externa
                  </p>
                  <button
                    type="button"
                    onClick={handleSelectExternal}
                    className="text-[10px] text-[var(--brand-primary)] hover:underline touch-manipulation"
                  >
                    Ver todas
                  </button>
                </div>
              </div>
              {filteredExternal.slice(0, 3).map((conv) => {
                const name = conv.guest_name ?? conv.guest_email ?? "Visitante";
                const unread = conv.unread_count ?? 0;
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={handleSelectExternal}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 hover:bg-[hsl(var(--muted))] active:bg-[hsl(var(--muted))] transition-colors text-left touch-manipulation"
                  >
                    <div className="relative shrink-0">
                      <div className="h-8 w-8 rounded-full bg-violet-100 dark:bg-violet-900 flex items-center justify-center text-xs font-semibold text-violet-600 dark:text-violet-300 uppercase">
                        {name[0]}
                      </div>
                      {unread > 0 && (
                        <span className="absolute -top-1 -right-1 h-4 min-w-4 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center px-1 ring-1 ring-[hsl(var(--card))]">
                          {unread > 99 ? "99+" : unread}
                        </span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={["text-xs truncate", unread > 0 ? "font-semibold" : "font-medium"].join(" ")}>{name}</p>
                      {conv.last_message?.body ? (
                        <p className={["text-[10px] truncate", unread > 0 ? "text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))]"].join(" ")}>
                          {renderMentionText(conv.last_message.body)}
                        </p>
                      ) : (
                        <p className="text-[10px] text-violet-400">Conversación activa</p>
                      )}
                    </div>
                  </button>
                );
              })}
              {filteredExternal.length > 3 && (
                <button
                  type="button"
                  onClick={handleSelectExternal}
                  className="w-full px-3 py-2 text-[10px] text-[var(--brand-primary)] hover:bg-[hsl(var(--muted))] transition-colors text-center touch-manipulation"
                >
                  +{filteredExternal.length - 3} mas en bandeja externa
                </button>
              )}
              <div className="border-b border-[hsl(var(--border))]" />
            </>
          )}

          {/* Recent internal conversations */}
          <div className="px-3 py-1.5 sticky top-0 bg-[hsl(var(--card))]">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-[hsl(var(--muted-foreground))]">
              Mensajes recientes
            </p>
          </div>

          {isLoading && (
            <div className="p-3 space-y-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="flex items-center gap-2">
                  <Skeleton className="h-8 w-8 rounded-full shrink-0" />
                  <div className="flex-1 space-y-1">
                    <Skeleton className="h-2.5 w-3/4 rounded" />
                    <Skeleton className="h-2 w-1/2 rounded" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {!isLoading && !filteredConversations.length && (
            <p className="text-xs text-[hsl(var(--muted-foreground))] p-4 text-center">
              {search ? "Sin resultados." : "Sin conversaciones"}
            </p>
          )}

          {filteredConversations.map((conv) => {
            const name = getConversationDisplayName(conv, currentUserId);
            const titleLabel = getConversationTitleLabel(conv, currentUserId);
            const avatarUrl = getAvatarUrl(conv, currentUserId);
            const avatarEmoji = getAvatarEmoji(conv);
            // Same online-dot the main ChatSidebar list shows (ChatConversationItem) —
            // this popover was rendering the identical direct-conversation row without it.
            const otherMember = conv.type === "direct"
              ? (conv.members ?? []).find((m) => m.userId !== currentUserId)
              : null;
            const online = otherMember ? isUserOnline(otherMember.userId) : false;
            return (
              <ConversationRowActions
                key={conv.id}
                conversation={conv}
                currentUserId={currentUserId}
                onAction={handleConversationAction}
                swipeOpenId={openRowId}
                onSwipeOpen={setOpenRowId}
              >
                <button
                  type="button"
                  onClick={() => handleSelect(conv)}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 hover:bg-[hsl(var(--muted))] active:bg-[hsl(var(--muted))] transition-colors text-left touch-manipulation bg-[hsl(var(--background))]"
                >
                  <AvatarCircle avatarUrl={avatarUrl} avatarEmoji={avatarEmoji} type={conv.type} name={name} size="md" online={online} />
                  <div className="flex-1 min-w-0">
                    <p className={["text-xs truncate", conv.unread_count > 0 ? "font-semibold" : "font-medium"].join(" ")}>{titleLabel}</p>
                    {conv.last_message?.body && (
                      <p className={["text-[10px] truncate", conv.unread_count > 0 ? "text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))]"].join(" ")}>
                        {renderMentionText(conv.last_message.body)}
                      </p>
                    )}
                  </div>
                  {conv.unread_count > 0 && (
                    <span className="h-4 min-w-4 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center px-1 shrink-0">
                      {conv.unread_count > 99 ? "99+" : conv.unread_count}
                    </span>
                  )}
                </button>
              </ConversationRowActions>
            );
          })}

          {/* Footer */}
          <div className="border-t border-[hsl(var(--border))] mt-1">
            <button
              type="button"
              onClick={handleViewAll}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-3 text-xs font-medium text-[var(--brand-primary)] hover:bg-[hsl(var(--muted))] transition-colors touch-manipulation"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Ver todos los chats
            </button>
          </div>
        </div>
      </div>

      <CreateChatModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={handleCreated}
      />
    </>
  );
}

// --- Hub inner ---

function FloatingChatHubInner({ hasFooter }) {
  const { session, userProfile } = useAuth();
  const { edge, yPx, isOpen, hidden, openChats, setPosition, toggle, close, closeChat, toggleMinimize, hide } =
    useChatFloatStore();
  const queryClient = useQueryClient();
  const { on } = useRealtimeContext();
  const { prefs } = useChatPreferences();
  const canReadChat = useCan("chat.conversations.read");

  const { data, isLoading, isError } = useQuery({
    queryKey: ["chat-conversations"],
    queryFn: () => runly.chat.listConversations({}, session?.access_token),
    enabled: Boolean(session?.access_token) && canReadChat,
    staleTime: 30_000,
    // Safety net: RealtimeProvider invalidates this on every chat broadcast and
    // on each (re)join of the user channel.
    refetchInterval: 120_000,
    refetchOnWindowFocus: true,
  });
  const conversations = data?.data ?? [];
  const totalUnread = conversations.reduce((sum, c) => sum + (c.unread_count ?? 0), 0);

  // Same cache entry as the external inbox screen, kept fresh by its company
  // broadcast subscription, so both never fetch the same list twice.
  const { data: externalData } = useExternalInbox("open");
  const externalConversations = externalData?.data ?? [];

  // Internal previews are invalidated once by RealtimeProvider. External
  // inbox events additionally affect the shared inbox query.
  useEffect(() => {
    const unsub2 = on("external_message", () => {
      invalidateRealtimeQuery(queryClient, ["chat-conversations"]);
      invalidateRealtimeQuery(queryClient, ["chat-external-inbox"]);
    });
    const unsub3 = on("new_external_conversation", () => {
      invalidateRealtimeQuery(queryClient, ["chat-conversations"]);
      invalidateRealtimeQuery(queryClient, ["chat-external-inbox"]);
    });
    return () => { unsub2(); unsub3(); };
  }, [on, queryClient]);

  const safeArea = useSafeAreaInsets();
  const keyboard = useKeyboardViewport();
  const bottomReserve = useShellLayoutStore((s) => s.bottomReserve);
  const suspended = useShellLayoutStore((s) => s.floatingSuspended);
  const tuckedScreen = useShellLayoutStore((s) => s.floatingTucked);
  useEffect(() => { useShellLayoutStore.getState().setFloatingEdge(edge); }, [edge]);
  const { top: viewportTop, bottom: viewportBottom, y: floatingY } = floatingChatBounds({ height: window.innerHeight, safeArea, keyboard, y: yPx, size: BS, reserve: bottomReserve });
  // Desktop: until dragged elsewhere, the bubble sits in the footer row so it never covers content.
  const canDock = hasFooter && Boolean(window.matchMedia?.(DOCK_QUERY).matches);
  const docked = canDock && yPx === null && edge === "right" && !bottomReserve;
  const dockGap = (FOOTER_H - BS) / 2;
  const effectiveY = docked ? window.innerHeight - BS - dockGap : floatingY;
  const isMobile = window.innerWidth < 640;
  const maxWins = isMobile ? 0 : 3;

  const isDragRef = useRef(false);
  const dragStartRef = useRef(null);
  const [dragPos, setDragPos] = useState(null);
  const [overDropZone, setOverDropZone] = useState(false);
  const panelRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => { if (e.key === "Escape") toggle(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, toggle]);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e) => {
      if (panelRef.current && !panelRef.current.contains(e.target)) toggle();
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [isOpen, toggle]);

  const handlePointerDown = useCallback(
    (e) => {
      e.stopPropagation();
      e.preventDefault();
      isDragRef.current = false;
      dragStartRef.current = { x: e.clientX, y: e.clientY, type: e.pointerType };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    [],
  );

  const handlePointerMove = useCallback((e) => {
    if (!dragStartRef.current) return;
    const threshold = dragStartRef.current.type === "touch" ? 12 : 6;
    const dx = Math.abs(e.clientX - dragStartRef.current.x);
    const dy = Math.abs(e.clientY - dragStartRef.current.y);
    if (dx > threshold || dy > threshold) {
      isDragRef.current = true;
      setDragPos({ x: e.clientX, y: e.clientY });
      setOverDropZone(isInBubbleDropZone({ x: e.clientX, y: e.clientY }, viewportSize()));
    }
  }, []);

  const handlePointerUp = useCallback(
    (e) => {
      if (!dragStartRef.current) return;
      if (isDragRef.current) {
        if (isInBubbleDropZone({ x: e.clientX, y: e.clientY }, viewportSize())) {
          hide();
        } else {
          const newEdge = e.clientX > window.innerWidth / 2 ? "right" : "left";
          const clampedY = Math.max(
            viewportTop,
            Math.min(e.clientY - BS / 2, viewportBottom - BS),
          );
          // Dropped back on the footer: dock again.
          setPosition(newEdge, canDock && newEdge === "right" && e.clientY > window.innerHeight - FOOTER_H ? null : clampedY);
        }
        setDragPos(null);
        setOverDropZone(false);
      } else {
        toggle();
      }
      isDragRef.current = false;
      dragStartRef.current = null;
    },
    [setPosition, toggle, hide, viewportTop, viewportBottom, canDock],
  );

  const handlePointerCancel = useCallback(() => {
    isDragRef.current = false;
    dragStartRef.current = null;
    setDragPos(null);
    setOverDropZone(false);
  }, []);

  if (isError || hidden) return null;

  // z-45: above sidebar (z-40) but below Dialog overlay (z-50)
  const Z_BUBBLE = 45;
  const Z_WIN    = 45;
  const Z_PANEL  = 45;

  // Tucked (dense screens, shellLayout floatingTucked): flush with the edge, mostly off-screen; hover/focus slides it out.
  const tucked = tuckedScreen && !docked && !isOpen && !dragPos;
  const bubbleStyle = dragPos
    ? { position: "fixed", left: dragPos.x - BS / 2, top: dragPos.y - BS / 2, zIndex: Z_BUBBLE }
    : { position: "fixed", [edge]: `calc(${tucked ? 0 : BM}px + var(--sa${edge === 'right' ? 'r' : 'l'}, 0px))`, ...(docked ? { bottom: dockGap } : { top: effectiveY }), zIndex: Z_BUBBLE,
        // A full-screen screen surface (Home composer results on a phone) has the floor: step aside, come back when it closes.
        transition: "top 220ms cubic-bezier(0.22,1,0.36,1), opacity 150ms ease-out, transform 150ms ease-out",
        ...(suspended && !isOpen ? { opacity: 0, transform: "scale(0.9)", pointerEvents: "none" } : null) };

  // Panel grows toward whichever side of the bubble has more vertical room —
  // "above" (its bottom pinned to the bubble's bottom, growing upward, the
  // original/common layout when the bubble sits low on screen) or "below"
  // (its top pinned to the bubble's top, growing downward, needed when the
  // bubble has been dragged near the top of the screen). maxHeightPx caps it
  // to whatever room actually exists on that side so it can never push past
  // the opposite edge either.
  const PANEL_GAP = 8;
  const spaceAbove = effectiveY + BS - viewportTop - PANEL_GAP;
  const spaceBelow = viewportBottom - effectiveY - PANEL_GAP;
  const panelPlacement = spaceAbove >= spaceBelow ? "above" : "below";
  const panelAnchorPx = panelPlacement === "above"
    ? window.innerHeight - effectiveY - BS // bubble's bottom edge, panel grows up from there
    : effectiveY; // bubble's top edge, panel grows down from there
  const panelMaxHeightPx = Math.max(0, panelPlacement === "above" ? spaceAbove : spaceBelow);

  return createPortal(
    // chat-glass-theme + chatPreferencesStyle: this whole tree is portaled
    // straight to document.body, as a SIBLING of (not nested inside) the
    // .chat-glass-theme element ChatScreen/MiniChatWindow render — CSS custom
    // properties only inherit down the DOM tree, so without its own copy of
    // this wrapper the bubble, its avatar and the conversation-list panel's
    // avatars/text never saw the user's chosen accent color (or font-scale/
    // wallpaper prefs), always falling back to the company's raw brand color
    // regardless of what was picked in chat settings. position:fixed
    // descendants are unaffected — a plain div with no transform/filter/
    // perspective doesn't become their containing block.
    <div className="chat-glass-theme" style={chatPreferencesStyle(prefs)}>
      {openChats.slice(0, maxWins).map((entry, i) => {
        const freshConv = conversations.find((c) => c.id === entry.id);
        const liveEntry = freshConv ? { ...entry, conversation: freshConv } : entry;
        return (
          <MiniChatWindow
            key={entry.id}
            entry={liveEntry}
            index={i}
            edge={edge}
            zIndex={Z_WIN}
            onClose={() => closeChat(entry.id)}
            onMinimize={() => toggleMinimize(entry.id)}
          />
        );
      })}

      {isOpen && (
        <div ref={panelRef} onPointerDown={(e) => e.stopPropagation()}>
          <ConversationPanel
            conversations={conversations}
            externalConversations={externalConversations}
            isLoading={isLoading}
            edge={edge}
            placement={panelPlacement}
            anchorPx={panelAnchorPx}
            maxHeightPx={panelMaxHeightPx}
            zIndex={Z_PANEL}
            currentUserId={userProfile?.id}
          />
        </div>
      )}

      {/* Drag-to-close drop zone — appears at bottom-center while dragging */}
      {dragPos && <BubbleDropZone active={overDropZone} label="Ocultar chat" zIndex={Z_BUBBLE - 1} />}

      <div style={bubbleStyle} inert={(suspended && !isOpen) || undefined}>
        <button
          type="button"
          aria-label={(isOpen ? "Cerrar chat" : "Abrir chat") + (totalUnread > 0 ? `, ${totalUnread > 99 ? "99+" : totalUnread} sin leer` : "")}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          style={{ touchAction: "none" }}
          className={[
            "h-11 w-11 rounded-full shadow-xl flex items-center justify-center relative",
            "cursor-grab select-none",
            dragPos ? "scale-110 shadow-2xl" : "transition-transform active:scale-95",
            tucked ? (edge === "right" ? "translate-x-[72%] hover:translate-x-[30%] focus-visible:translate-x-0" : "-translate-x-[72%] hover:-translate-x-[30%] focus-visible:translate-x-0") + " opacity-90 hover:opacity-100" : "",
            userProfile?.avatarUrl ? "bg-[hsl(var(--muted))]" : "bg-(--brand-primary) text-white",
            isOpen ? "ring-2 ring-white/30" : "",
          ].join(" ")}
        >
          <div className="h-full w-full rounded-full flex items-center justify-center overflow-hidden">
            <BubbleAvatar avatarUrl={userProfile?.avatarUrl} name={userProfile?.displayName} />
          </div>
          {totalUnread > 0 && (
            <span aria-hidden="true" className={`absolute -top-1.5 ${tucked && edge === "right" ? "-left-1.5" : "-right-1.5"} h-5 min-w-5 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center px-1 shadow-md pointer-events-none ring-2 ring-[hsl(var(--background))]`}>
              {totalUnread > 99 ? "99+" : totalUnread}
            </span>
          )}
        </button>
      </div>
    </div>,
    document.body,
  );
}

export function FloatingChatHub({ hasFooter = false }) {
  const { session } = useAuth();
  if (!session) return null;
  // Own Provider instance, same pattern as MiniChatWindow's — reads/writes
  // the same server-backed preference key, so a change made anywhere (the
  // main ChatScreen's settings dialog, another open MiniChatWindow) is
  // reflected here too (see the cross-instance sync fix in
  // useChatPreferences.jsx's update()).
  return (
    <ChatPreferencesProvider>
      <FloatingChatHubInner hasFooter={hasFooter} />
    </ChatPreferencesProvider>
  );
}
