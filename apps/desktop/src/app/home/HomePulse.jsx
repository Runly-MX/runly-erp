// Runly Pulse (H5): a small stack of contextual cards under the shortcuts. No AI.
// Data budget: the notification counters are the top bar's own cached query (no new
// request); agenda, my tasks and approvals reuse the exact queries of the Mi espacio
// widgets / Mi trabajo (shared cache), each only for modules the person has, and only
// after the Home is idle, so they never compete with its first paint.
// Nothing to say -> nothing rendered (no empty gap). Swipe, arrows or the buttons change
// card; nothing rotates on its own. Dismissal lasts the session (sessionStorage).
import { useCan } from "../../auth/useCan";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { AlarmClock, CalendarClock, ChevronLeft, ChevronRight, ListChecks, MessageSquareDot, ShieldCheck, X } from "lucide-react";
import { useAuth } from "../../auth/AuthProvider";
import { runly } from "../../lib/runly";
import { NOTIFICATION_SUMMARY_KEY } from "../../lib/notificationSync";
import { buildPulseCards, modulePulseCards, MODULE_PULSE_MAX, withoutDismissed } from "../../lib/pulse";
import { getModuleLaunchPath } from "../../lib/runtimeModules";
import { glassTileStyle } from "../../lib/paletteAccent";
import { SPRING_SNAP } from "../../lib/motion";
import { useShellLayoutStore } from "../../stores/shellLayout";
import { unwrap, useWidgetQuery } from "./widgets/WidgetFrame";

const ICONS = { AlarmClock, CalendarClock, ListChecks, MessageSquareDot, ShieldCheck };
const DISMISS_KEY = "runly.pulse.dismissed";
const DAY_MS = 86_400_000;

function readDismissed() {
  try { return JSON.parse(sessionStorage.getItem(DISMISS_KEY) ?? "{}") ?? {}; } catch { return {}; }
}

// True once the browser is idle after the Home mounted (or 1.5 s at the latest).
function useIdleReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const done = () => setReady(true);
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(done, { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const t = setTimeout(done, 1200);
    return () => clearTimeout(t);
  }, []);
  return ready;
}

// Count widgets that modules opted into Pulse (manifest homeWidgets[].pulse): same endpoint and
// cache key as the Mi espacio widget, so the API keeps the permission check; capped and deferred.
function useModulePulseSources(modules, ready) {
  const { session } = useAuth();
  const token = session?.access_token;
  const declared = useMemo(
    () => modules
      .flatMap((module) => (Array.isArray(module.manifest?.homeWidgets) ? module.manifest.homeWidgets : [])
        .filter((widget) => widget?.kind === "count" && widget.pulse && typeof widget.key === "string")
        .map((widget) => ({ module, widget })))
      .sort((a, b) => `${a.module.key}${a.widget.key}`.localeCompare(`${b.module.key}${b.widget.key}`))
      .slice(0, MODULE_PULSE_MAX),
    [modules],
  );
  const results = useQueries({
    queries: declared.map(({ module, widget }) => ({
      queryKey: ["home-widget", "module-widget", module.key, widget.key, token],
      queryFn: () => runly.modules.homeWidgetData(module.key, widget.key, token),
      enabled: Boolean(token) && ready,
      staleTime: 60_000,
      retry: false,
    })),
  });
  return useMemo(
    () => modulePulseCards(declared.map(({ module, widget }, i) => ({
      module: { key: module.key, name: module.name, color: module.color, launchPath: getModuleLaunchPath(module) },
      widget,
      total: unwrap(results[i]?.data)?.total ?? 0,
    }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [declared, results.map((r) => r.data).join("|")],
  );
}

function usePulseCards(moduleKeys, modules) {
  const { session } = useAuth();
  const token = session?.access_token;
  const ready = useIdleReady();
  const has = (k) => moduleKeys.has(k);
  const moduleCards = useModulePulseSources(modules, ready);

  const canReadNotifications = useCan("notifications.read");
  // Same key and fetcher as the top bar's NotificationBell: served from its cache.
  const { data: summary } = useQuery({
    queryKey: [...NOTIFICATION_SUMMARY_KEY, token],
    queryFn: () => runly.notifications.summary(token),
    enabled: Boolean(token) && canReadNotifications,
    staleTime: 30_000,
  });
  // Same range and key as the Agenda widget (now -> +7 days, keyed by the hour).
  const range = useMemo(() => {
    const now = new Date();
    return { start: now.toISOString(), end: new Date(now.getTime() + 7 * DAY_MS).toISOString() };
  }, []);
  const agenda = useWidgetQuery(["agenda", range.start.slice(0, 13)], (t) => runly.calendar.listEvents(t, range), { enabled: ready && has("runly.calendar") });
  const tasks = useWidgetQuery(["my-tasks"], (t) => runly.projects.listMyTasks(t), { enabled: ready && has("runly.projects") });
  // Same query as usePendingWidgetAccess (Mi espacio, Mi trabajo): the API only asks for being the approver.
  const { data: approvals } = useQuery({
    queryKey: ["pending-widget-access", "approvals", token],
    queryFn: async () => (await runly.modules.myAutomationApprovals(token))?.data ?? [],
    enabled: Boolean(token) && ready,
    staleTime: 60_000,
    retry: false,
  });

  return useMemo(
    () => buildPulseCards({
      summary: has("runly.chat") ? summary : null,
      events: unwrap(agenda.data) ?? null,
      tasks: unwrap(tasks.data) ?? null,
      approvals: Array.isArray(approvals) ? approvals : null,
      moduleCards,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [summary, agenda.data, tasks.data, approvals, moduleKeys, moduleCards],
  );
}

export function HomePulse({ modules, onHeight }) {
  const navigate = useNavigate();
  // On a phone the chat bubble floats over this card; keep the dismiss control on the other side.
  const bubbleEdge = useShellLayoutStore((s) => s.floatingEdge);
  const moduleKeys = useMemo(() => new Set(modules.map((m) => m.key)), [modules]);
  const all = usePulseCards(moduleKeys, modules);
  const [dismissed, setDismissed] = useState(readDismissed);
  const cards = useMemo(() => withoutDismissed(all, dismissed), [all, dismissed]);
  const [index, setIndex] = useState(0);
  const [dir, setDir] = useState(1);
  // A swipe must not end as a click on the card (which would open it).
  const dragged = useRef(false);
  const i = Math.min(index, Math.max(cards.length - 1, 0));
  // Tell the Inicio how much room this block takes (with its margin) so it can keep the centered set above it in place.
  const sectionRef = useRef(null);
  const shown = cards.length > 0;
  useLayoutEffect(() => {
    const el = sectionRef.current;
    if (!shown || !el || !onHeight) return undefined;
    const report = () => onHeight(Math.round(el.offsetHeight + parseFloat(getComputedStyle(el).marginTop || "0")));
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => { ro.disconnect(); onHeight(0); };
  }, [shown, onHeight]);
  if (cards.length === 0) return null;
  const card = cards[i];
  const Icon = ICONS[card.icon] ?? ListChecks;

  function go(step) {
    if (cards.length < 2) return;
    setDir(step);
    setIndex((i + step + cards.length) % cards.length);
  }
  function dismiss() {
    const next = { ...dismissed, [card.id]: card.signature };
    setDismissed(next);
    try { sessionStorage.setItem(DISMISS_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  }

  return (
    <motion.section
      ref={sectionRef}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: "easeOut" }}
      aria-label="Pulse: lo importante ahora"
      aria-roledescription="carrusel"
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
      }}
      className="mt-8 w-full max-w-xl text-left md:mt-10"
    >
      <div className="relative">
        {/* The stack: up to two cards peek behind the current one (static, decorative). */}
        {cards.length > 2 && <div aria-hidden className="fluid-glass absolute inset-x-6 -bottom-3 h-full rounded-[1.4rem] opacity-50" />}
        {cards.length > 1 && <div aria-hidden className="fluid-glass absolute inset-x-3 -bottom-1.5 h-full rounded-[1.5rem] opacity-80" />}
        <AnimatePresence mode="popLayout" initial={false} custom={dir}>
          <motion.div
            key={card.id}
            custom={dir}
            initial={{ opacity: 0, x: dir * 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: dir * -40 }}
            transition={SPRING_SNAP}
            drag={cards.length > 1 ? "x" : false}
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.5}
            onDragStart={() => { dragged.current = true; }}
            onDragEnd={(_e, info) => {
              if (info.offset.x < -60) go(1);
              else if (info.offset.x > 60) go(-1);
              setTimeout(() => { dragged.current = false; }, 0);
            }}
            role="group"
            aria-roledescription="tarjeta"
            aria-label={`${i + 1} de ${cards.length}: ${card.title}`}
            className="fluid-glass fluid-glass-strong relative flex touch-pan-y items-center gap-3 rounded-[1.6rem] p-3 pr-2 max-sm:data-[bubble=right]:flex-row-reverse max-sm:data-[bubble=right]:pl-2 max-sm:data-[bubble=right]:pr-3"
            data-bubble={bubbleEdge}
          >
            <button
              type="button"
              onClick={() => { if (!dragged.current) navigate(card.target); }}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-2xl text-left outline-none focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.9rem]" style={glassTileStyle(card.accent)}>
                <Icon size={20} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-[hsl(var(--foreground))]">{card.title}</span>
                <span className="block truncate text-xs text-[hsl(var(--muted-foreground))]">{card.detail}</span>
                <span className="block truncate text-[11px] text-[hsl(var(--muted-foreground))]/80">{card.reason}</span>
              </span>
            </button>
            <button
              type="button"
              onClick={dismiss}
              aria-label={`Descartar: ${card.title}`}
              title="Descartar por ahora"
              className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-[hsl(var(--muted-foreground))] outline-none hover:bg-[hsl(var(--foreground)/0.06)] hover:text-[hsl(var(--foreground))] focus-visible:ring-2 focus-visible:ring-(--brand-primary)/50"
            >
              <X size={16} aria-hidden />
            </button>
          </motion.div>
        </AnimatePresence>
      </div>
      {cards.length > 1 && (
        <div className="mt-4 flex items-center justify-center gap-1 text-xs text-[hsl(var(--muted-foreground))]">
          <button type="button" aria-label="Tarjeta anterior" onClick={() => go(-1)} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full hover:bg-[hsl(var(--foreground)/0.06)]">
            <ChevronLeft size={16} aria-hidden />
          </button>
          <span aria-live="polite" className="min-w-12 text-center tabular-nums">{i + 1} de {cards.length}</span>
          <button type="button" aria-label="Tarjeta siguiente" onClick={() => go(1)} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full hover:bg-[hsl(var(--foreground)/0.06)]">
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>
      )}
    </motion.section>
  );
}
