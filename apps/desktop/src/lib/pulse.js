// Runly Pulse (Home 2.0, H5): the small card stack under the greeting. No AI and no
// new endpoints: cards come from data the Home already has or shares with Mi espacio
// (notification counters, agenda, my tasks, automation approvals), ranked by plain,
// explainable rules. Each card says why it is there (`reason`).
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const PULSE_MAX = 5;

function startOfDay(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function timeLabel(iso) {
  return new Date(iso).toLocaleTimeString("es-MX", { hour: "numeric", minute: "2-digit" });
}

// Rules, highest first:
//   event starting within 60 min .... 95   (time-critical)
//   approvals waiting on you ........ 90   (someone else is blocked)
//   overdue tasks ................... 85
//   tasks due today ................. 75
//   event later today (within 12 h) . 70
//   unread messages ................. 60 + count (max +10)
//   tasks due tomorrow .............. 55
// Cards a module declares through homeWidgets[].pulse (count widgets). `sources` come from
// the same permission-checked widget endpoint Mi espacio uses: [{ module, widget, total }].
// Only a positive count shows; at most MODULE_PULSE_MAX sources are ever read, and module
// cards rank below the platform rules above (high 65, normal 50).
export const MODULE_PULSE_MAX = 3;
export function modulePulseCards(sources = []) {
  return sources
    .filter((s) => s?.module?.key && s.widget?.key && Number(s.total) > 0)
    .map(({ module, widget, total }) => ({
      id: `module:${module.key}:${widget.key}`,
      signature: String(total),
      priority: widget.pulse?.priority === "high" ? 65 : 50,
      reason: widget.pulse?.reason ?? `Pendiente en ${module.name}`,
      icon: "ListChecks",
      accent: module.color,
      moduleKey: module.key,
      title: `${total} · ${widget.label}`,
      detail: module.name,
      target: module.launchPath,
    }));
}

export function buildPulseCards({ now = Date.now(), summary = null, events = null, tasks = null, approvals = null, moduleCards = [] } = {}) {
  const cards = [...moduleCards];
  const today = startOfDay(now);

  if (Array.isArray(events)) {
    const next = events
      .filter((ev) => ev?.id && ev.startAt && !ev.allDay && new Date(ev.startAt).getTime() >= now - 5 * 60_000)
      .sort((a, b) => new Date(a.startAt) - new Date(b.startAt))[0];
    const startsIn = next ? new Date(next.startAt).getTime() - now : Infinity;
    if (next && startsIn <= 12 * HOUR) {
      const soon = startsIn <= HOUR;
      const minutes = Math.max(0, Math.round(startsIn / 60_000));
      cards.push({
        id: `event:${next.id}`,
        signature: `${next.id}:${next.startAt}`,
        priority: soon ? 95 : 70,
        reason: soon ? "Empieza en menos de una hora" : "Es tu próximo evento de hoy",
        icon: "CalendarClock",
        accent: "#0ea5e9",
        moduleKey: "runly.calendar",
        title: next.title || "Evento sin título",
        detail: soon ? (minutes <= 1 ? "Empieza ahora" : `Empieza en ${minutes} min`) : `Hoy a las ${timeLabel(next.startAt)}`,
        target: `/app/m/runly.calendar/calendar?open=event:${next.id}`,
      });
    }
  }

  if (Array.isArray(approvals) && approvals.length) {
    cards.push({
      id: "approvals",
      signature: approvals.map((a) => a.id).sort().join(","),
      priority: 90,
      reason: "Una automatización espera tu decisión",
      icon: "ShieldCheck",
      accent: "#f59e0b",
      moduleKey: "runly.automations",
      title: approvals.length === 1 ? "1 aprobación pendiente" : `${approvals.length} aprobaciones pendientes`,
      detail: approvals[0]?.message ?? "Revisa y decide",
      target: "/app/work", // Mi trabajo offers the approvals section whenever something waits on you
    });
  }

  if (tasks?.items?.length) {
    const open = tasks.items.filter((t) => t?.id && t.dueDate);
    const overdue = open.filter((t) => new Date(t.dueDate).getTime() < today);
    const dueToday = open.filter((t) => { const d = startOfDay(new Date(t.dueDate).getTime()); return d === today; });
    const dueTomorrow = open.filter((t) => startOfDay(new Date(t.dueDate).getTime()) === today + DAY);
    const taskCard = (list, kind, priority, title, reason) => {
      const first = list[0];
      cards.push({
        id: `tasks:${kind}`,
        signature: list.map((t) => t.id).sort().join(","),
        priority,
        reason,
        icon: kind === "overdue" ? "AlarmClock" : "ListChecks",
        accent: kind === "overdue" ? "#ef4444" : "#8b5cf6",
        moduleKey: "runly.projects",
        title: list.length === 1 ? first.title : title(list.length),
        detail: list.length === 1 ? (first.project?.name ?? "Mis tareas") : `${first.title} y ${list.length - 1} más`,
        target: list.length === 1 ? `/app/m/runly.projects?open=task:${first.id}&project=${first.projectId}` : "/app/work",
      });
    };
    if (overdue.length) taskCard(overdue, "overdue", 85, (n) => `${n} tareas vencidas`, "Ya pasó su fecha");
    if (dueToday.length) taskCard(dueToday, "today", 75, (n) => `${n} tareas vencen hoy`, "Vence hoy");
    if (dueTomorrow.length) taskCard(dueTomorrow, "tomorrow", 55, (n) => `${n} tareas vencen mañana`, "Vence mañana");
  }

  const unread = Number(summary?.unreadByCategory?.messages ?? 0);
  if (unread > 0) {
    cards.push({
      id: "messages",
      signature: String(unread),
      priority: 60 + Math.min(unread, 10),
      reason: "Mensajes que aún no lees",
      icon: "MessageSquareDot",
      accent: "#7c3aed",
      moduleKey: "runly.chat",
      title: unread === 1 ? "1 mensaje sin leer" : `${unread} mensajes sin leer`,
      detail: "Abre tu bandeja de Chat",
      target: "/app/m/runly.chat/chat/inbox",
    });
  }

  const seen = new Set();
  return cards
    .filter((c) => (seen.has(c.id) ? false : seen.add(c.id)))
    .sort((a, b) => b.priority - a.priority)
    .slice(0, PULSE_MAX);
}

// A dismissed card stays hidden for the session only while nothing about it changed
// (same signature): a new message, task or event brings it back.
export function withoutDismissed(cards, dismissed = {}) {
  return cards.filter((c) => dismissed[c.id] !== c.signature);
}
