import { useState, useEffect } from "react";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  PersonAvatar,
  SegmentedControl,
  Skeleton,
  Switch,
  renderMentionText,
} from "@runly/ui";
import { Check, ChevronDown, ExternalLink, Inbox, MessageSquare, Search, UserCheck } from "lucide-react";
import { ChatWindow } from "../components/ChatWindow";
import { useExternalInbox } from "../hooks/useExternalInbox";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../../auth/AuthProvider";
import { runly } from "../../../lib/runly";

// ------------------------------------------------------------------
// Utilities
// ------------------------------------------------------------------

function formatRelative(date) {
  if (!date) return "";
  const d = new Date(date);
  const now = new Date();
  const diffMs = now - d;
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "ahora";
  if (diffMin < 60) return `hace ${diffMin} min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `hace ${diffH}h`;
  const diffD = Math.floor(diffH / 24);
  if (diffD === 1) return "ayer";
  if (diffD < 7) return d.toLocaleDateString("es-MX", { weekday: "short" });
  return d.toLocaleDateString("es-MX", { day: "numeric", month: "short" });
}

function formatExact(date) {
  if (!date) return "";
  return new Date(date).toLocaleString("es-MX", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" });
}

// ------------------------------------------------------------------
// Conversation list item
// ------------------------------------------------------------------

const STATUS_OPTIONS = [
  { value: "open", label: "Abiertos" },
  { value: "pending", label: "Pendientes" },
  { value: "closed", label: "Cerrados" },
];

function ExternalConversationItem({ conv, isActive, onClick }) {
  const name = conv.guest_name ?? conv.guest_email ?? "Visitante";
  const unread = conv.unread_count ?? 0;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={isActive ? "true" : undefined}
      className={[
        "flex w-full touch-manipulation items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--ring))]",
        isActive
          ? "bg-[color-mix(in_srgb,var(--brand-primary)_14%,transparent)]"
          : "hover:bg-[color-mix(in_srgb,var(--brand-primary)_6%,transparent)]",
      ].join(" ")}
    >
      <div className="relative shrink-0">
        <PersonAvatar name={name} size="md" />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 h-4 min-w-4 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center px-1 ring-2 ring-[hsl(var(--background))]">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <p className={["text-sm truncate", unread > 0 ? "font-semibold" : "font-medium"].join(" ")}>{name}</p>
          <span className="shrink-0 text-xs tabular-nums text-[hsl(var(--muted-foreground))]">
            {formatRelative(conv.last_message?.createdAt ?? conv.created_at)}
          </span>
        </div>
        {conv.last_message?.body && (
          <p className={["text-xs truncate mt-0.5", unread > 0 ? "text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))]"].join(" ")}>
            {renderMentionText(conv.last_message.body)}
          </p>
        )}
        {(conv.tracking_code || conv.guest_page_url) && (
          <p className="mt-0.5 flex min-w-0 gap-2 text-[11px] text-[hsl(var(--muted-foreground))]">
            {conv.tracking_code && <span className="shrink-0 font-mono">{conv.tracking_code}</span>}
            {conv.guest_page_url && <span className="truncate">{conv.guest_page_url.replace(/^https?:\/\//, "")}</span>}
          </p>
        )}
      </div>
    </button>
  );
}

// ------------------------------------------------------------------
// Session expiry countdown
// ------------------------------------------------------------------

function useExpiryCountdown(idleExpiresAt) {
  const [remaining, setRemaining] = useState("");

  useEffect(() => {
    if (!idleExpiresAt) return;
    function update() {
      const diffMs = new Date(idleExpiresAt) - new Date();
      if (diffMs <= 0) { setRemaining("Expirada"); return; }
      const mins = Math.floor(diffMs / 60000);
      const secs = Math.floor((diffMs % 60000) / 1000);
      setRemaining(mins > 0 ? `${mins}m ${secs}s` : `${secs}s`);
    }
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [idleExpiresAt]);

  return idleExpiresAt ? remaining : "";
}

// ------------------------------------------------------------------
// Operator reassignment dropdown
// ------------------------------------------------------------------

function ReassignDropdown({ conversationId, currentUserId, onReassigned }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["chat-available-operators"],
    queryFn: () => runly.chat.listAvailableOperators(token),
    enabled: open && Boolean(token),
    staleTime: 30_000,
  });

  const { mutate, isPending } = useMutation({
    mutationFn: (userId) => runly.chat.assignOperator(conversationId, userId, token),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chat-external-inbox"] });
      setOpen(false);
      onReassigned?.();
    },
  });

  const operators = data?.data ?? [];

  const current = operators.find((op) => op.id === currentUserId);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" disabled={isPending} className="w-full justify-between">
          <span className="flex min-w-0 items-center gap-2"><UserCheck aria-hidden /><span className="truncate">{current?.displayName ?? "Reasignar"}</span></span>
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {isLoading ? <div className="space-y-2 p-2"><Skeleton className="h-6 rounded" /><Skeleton className="h-6 rounded" /></div> : null}
        {!isLoading && operators.length === 0 ? (
          <p className="px-3 py-4 text-center text-sm text-[hsl(var(--muted-foreground))]">Nadie está disponible en este momento.</p>
        ) : null}
        {operators.map((op) => (
          <DropdownMenuItem key={op.id} onSelect={() => mutate(op.id)} className="gap-2">
            <PersonAvatar name={op.displayName ?? op.email ?? "Operador"} size="sm" />
            <span className="min-w-0 flex-1 truncate">{op.displayName ?? op.email ?? "Operador"}</span>
            {op.id === currentUserId ? <Check aria-label="Asignado" className="h-4 w-4 text-[var(--brand-primary)]" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ------------------------------------------------------------------
// Visitor info panel (right column) — desktop only
// ------------------------------------------------------------------

function VisitorInfoPanel({ conversation, onReassigned }) {
  const idleExpiresAt = conversation?.idle_expires_at ?? conversation?.idleExpiresAt;
  const countdown = useExpiryCountdown(conversation?.status !== "closed" ? idleExpiresAt : null);
  if (!conversation) return null;
  const name = conversation.guest_name ?? conversation.guest_email ?? "Visitante";
  const email = conversation.guest_email;
  const pageUrl = conversation.guest_page_url;
  const createdAt = conversation.created_at;
  const trackingCode = conversation.tracking_code ?? null;

  return (
    <aside aria-label="Datos del visitante" className="hidden w-72 shrink-0 flex-col overflow-y-auto border-l border-[hsl(var(--border))] p-4 lg:flex">
      <div className="flex flex-col items-center gap-2 pb-4 text-center">
        <PersonAvatar name={name} size="lg" />
        <div className="w-full min-w-0">
          <p className="truncate text-base font-semibold">{name}</p>
          {email && email !== name ? <p className="truncate text-sm text-[hsl(var(--muted-foreground))]">{email}</p> : null}
        </div>
        <Badge variant={conversation.status === "closed" ? "secondary" : conversation.status === "pending" ? "warning" : "success"}>
          {conversation.status === "open" ? "Abierta" : conversation.status === "pending" ? "Pendiente" : "Cerrada"}
        </Badge>
      </div>

      <dl className="divide-y divide-[hsl(var(--border))] border-y border-[hsl(var(--border))]">
        {trackingCode ? <VisitorFact label="Número de seguimiento"><span className="select-all font-mono">{trackingCode}</span></VisitorFact> : null}
        {pageUrl ? (
          <VisitorFact label="Página de origen">
            <a href={pageUrl} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-1 text-[var(--brand-primary)] hover:underline">
              <span className="truncate">{pageUrl.replace(/^https?:\/\//, "")}</span>
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
            </a>
          </VisitorFact>
        ) : null}
        {createdAt ? <VisitorFact label="Inicio de sesión">{formatExact(createdAt)}</VisitorFact> : null}
        {countdown ? (
          <VisitorFact label="La sesión expira en">
            <span className={`tabular-nums ${countdown === "Expirada" ? "text-red-600 dark:text-red-400" : "text-amber-700 dark:text-amber-400"}`}>{countdown}</span>
          </VisitorFact>
        ) : null}
        <VisitorFact label="Lectura del visitante">
          {conversation.guest_last_read_at ? `Visto ${formatRelative(conversation.guest_last_read_at)}` : "Aún no leído"}
        </VisitorFact>
      </dl>

      {conversation.status !== "closed" ? (
        <div className="pt-4">
          <p className="mb-1.5 text-xs text-[hsl(var(--muted-foreground))]">Operador asignado</p>
          <ReassignDropdown
            conversationId={conversation.id}
            currentUserId={conversation.assigned_user_id ?? conversation.assignedUserId}
            onReassigned={onReassigned}
          />
        </div>
      ) : null}
    </aside>
  );
}

function VisitorFact({ label, children }) {
  return (
    <div className="py-2.5">
      <dt className="text-xs text-[hsl(var(--muted-foreground))]">{label}</dt>
      <dd className="mt-0.5 min-w-0 text-sm">{children}</dd>
    </div>
  );
}

// ------------------------------------------------------------------
// Main screen
// ------------------------------------------------------------------

export function ExternalInboxScreen() {
  const [statusFilter, setStatusFilter] = useState("open");
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState("");
  const [isAvailable, setIsAvailable] = useState(false);
  const [togglingAvailability, setTogglingAvailability] = useState(false);
  // "list" | "chat" — only matters on mobile (<md)
  const [mobileView, setMobileView] = useState("list");

  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  const queryClient = useQueryClient();

  useEffect(() => {
    if (typeof userProfile?.availableForChat === "boolean") {
      setIsAvailable(userProfile.availableForChat);
    }
  }, [userProfile?.availableForChat]);

  // Debounce search to avoid firing on every keystroke
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  // Search is server-side: includes tracking_code, email, name
  const { data, isLoading } = useExternalInbox(statusFilter, debouncedSearch || null);
  const filtered = data?.data ?? [];

  async function handleToggleAvailability() {
    if (!token) return;
    setTogglingAvailability(true);
    try {
      const next = !isAvailable;
      await runly.chat.toggleAvailability(next, token);
      setIsAvailable(next);
    } catch { /* non-fatal */ }
    finally { setTogglingAvailability(false); }
  }

  function handleSelectConversation(conv) {
    setSelected(conv);
    setMobileView("chat");
  }

  function handleBack() {
    setMobileView("list");
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Top bar — compact on mobile */}
      <div className="shrink-0 px-3 sm:px-4 py-2 sm:py-3 flex items-center justify-between gap-3 border-b border-[hsl(var(--border))]">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-semibold tracking-tight truncate">Bandeja externa</h1>
          <p className="hidden sm:block text-xs text-[hsl(var(--muted-foreground))]">Conversaciones de quienes escriben desde tu sitio web</p>
        </div>
        <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm">
          <span className={isAvailable ? "font-medium" : "text-[hsl(var(--muted-foreground))]"}>{isAvailable ? "Disponible" : "No disponible"}</span>
          <Switch checked={isAvailable} disabled={togglingAvailability} onCheckedChange={handleToggleAvailability} aria-label="Disponible para atender conversaciones" />
        </label>
      </div>

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left: conversation list — full width on mobile when mobileView === "list", fixed w on desktop */}
        <aside className={[
          "flex flex-col shrink-0 border-r border-[hsl(var(--border))]",
          "w-full md:w-80",
          mobileView === "chat" ? "hidden md:flex" : "flex",
        ].join(" ")}>
          <div className="space-y-2 p-3 pb-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[hsl(var(--muted-foreground))]" aria-hidden />
              <Input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Buscar conversaciones" placeholder="Nombre, correo o seguimiento" className="pl-9" />
            </div>
            <SegmentedControl layout="row" ariaLabel="Estado de las conversaciones" options={STATUS_OPTIONS} value={statusFilter} onChange={setStatusFilter} />
          </div>

          {/* Conversation list */}
          <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
            {isLoading && Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 px-2 py-2">
                <Skeleton className="h-9 w-9 rounded-full" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3 w-28" />
                  <Skeleton className="h-2.5 w-40" />
                </div>
              </div>
            ))}
            {!isLoading && filtered.length === 0 && (
              <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
                <span className="media-placeholder flex h-14 w-14 items-center justify-center rounded-2xl"><Inbox className="h-6 w-6" strokeWidth={1.5} aria-hidden /></span>
                <p className="text-sm text-[hsl(var(--muted-foreground))]">
                  {search ? "Ninguna conversación coincide con tu búsqueda." : `No hay conversaciones ${statusFilter === "open" ? "abiertas" : statusFilter === "pending" ? "pendientes" : "cerradas"}.`}
                </p>
              </div>
            )}
            {filtered.map((conv) => (
              <ExternalConversationItem
                key={conv.id}
                conv={conv}
                isActive={selected?.id === conv.id}
                onClick={() => handleSelectConversation(conv)}
              />
            ))}
          </div>
        </aside>

        {/* Center: chat pane — full width on mobile when mobileView === "chat" */}
        <div className={[
          "flex flex-1 min-w-0 min-h-0",
          mobileView === "list" ? "hidden md:flex" : "flex",
        ].join(" ")}>
          {selected ? (
            <ChatWindow
              key={selected.id}
              conversation={selected}
              variant="external"
              onClose={handleBack}
              onConversationUpdate={(patch) =>
                setSelected((prev) => (prev ? { ...prev, ...patch } : prev))
              }
            />
          ) : (
            <div className="hidden flex-1 items-center justify-center p-6 md:flex">
              <EmptyState icon={MessageSquare} title="Elige una conversación" description="Aquí verás los mensajes y los datos de la persona que escribe desde tu sitio." className="w-full max-w-md" />
            </div>
          )}
        </div>

        {/* Right: visitor info — desktop only (lg+) */}
        <VisitorInfoPanel
          conversation={selected}
          onReassigned={() => queryClient.invalidateQueries({ queryKey: ["chat-external-inbox"] })}
        />
      </div>
    </div>
  );
}
