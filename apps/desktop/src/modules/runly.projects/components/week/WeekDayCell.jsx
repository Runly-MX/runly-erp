// One day of the "Semana" grid: weekday, number and the first tasks that cover it.
// Tapping the cell opens the full day; tapping a chip opens the task; holding a chip
// lifts it to move it to another day.
import { Plus } from "lucide-react";
import { taskSpan } from "../../lib/ganttLayout";
import { dayLabel } from "../../lib/weekLayout";

const cx = (...parts) => parts.filter(Boolean).join(" ");

export function TaskChip({ task, day, dragging, onPointerDown, onOpen, compact = false }) {
  const span = taskSpan(task);
  const continuesLeft = span && day != null && span.start < day;
  const continuesRight = span && day != null && span.end > day;
  const color = task.status?.color ?? "#6366f1";
  return (
    <div
      role="button"
      tabIndex={0}
      onPointerDown={(e) => onPointerDown?.(e, task, day)}
      onClick={(e) => { e.stopPropagation(); onOpen(task); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); onOpen(task); } }}
      onContextMenu={(e) => e.preventDefault()}
      title={task.title}
      className={cx(
        "flex min-w-0 cursor-pointer select-none items-center gap-1.5 px-1.5 text-left text-xs transition-[opacity,filter] motion-reduce:transition-none [-webkit-touch-callout:none] hover:brightness-95 dark:hover:brightness-125",
        compact ? "py-0.5" : "py-1 [@media(pointer:coarse)]:py-1.5",
        continuesLeft ? "rounded-l-none" : "rounded-l-md",
        continuesRight ? "rounded-r-none" : "rounded-r-md",
        dragging && "opacity-30",
      )}
      style={{ background: `color-mix(in srgb, ${color} 16%, transparent)` }}
    >
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color }} />
      <span className={cx("truncate", task.status?.isDone && "text-[hsl(var(--muted-foreground))] line-through")}>{task.title}</span>
    </div>
  );
}

export default function WeekDayCell({ day, today, tasks, maxVisible, dropTarget, draggingId, onOpenDay, onOpenTask, onChipPointerDown, onQuickAdd }) {
  const label = dayLabel(day);
  const isToday = day === today;
  const isPast = day < today;
  const visible = tasks.slice(0, maxVisible);
  const hidden = tasks.length - visible.length;
  const open = tasks.filter((task) => !task.status?.isDone).length;

  return (
    <div
      data-week-day={day}
      role="button"
      tabIndex={0}
      aria-label={`${label.weekday} ${label.number}, ${tasks.length} ${tasks.length === 1 ? "tarea" : "tareas"}`}
      onClick={() => onOpenDay(day)}
      onKeyDown={(e) => { if (e.key === "Enter") onOpenDay(day); }}
      // Inside the shell .surface-card wins over bg utilities; data-selected is its brand tint.
      data-selected={isToday || dropTarget || undefined}
      className={cx(
        "group/day surface-card surface-lift relative flex min-h-0 min-w-0 cursor-pointer flex-col gap-1 overflow-hidden rounded-xl p-2",
        dropTarget && "outline-2 outline-(--brand-primary)",
      )}
    >
      <div className="flex shrink-0 items-center gap-1.5">
        <span className={cx("text-xs font-medium", isToday ? "text-(--brand-primary)" : "text-[hsl(var(--muted-foreground))]", isPast && "opacity-60")}>{label.weekday}</span>
        <span className={cx("flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-sm font-semibold tabular-nums", isToday ? "bg-(--brand-primary) text-white" : isPast ? "text-[hsl(var(--muted-foreground))] opacity-60" : "")}>{label.number}</span>
        {open > 0 && <span className="ml-auto text-[10px] tabular-nums text-[hsl(var(--muted-foreground))]">{open}</span>}
        <button
          type="button"
          aria-label={`Nueva tarea el ${label.weekday} ${label.number}`}
          onClick={(e) => { e.stopPropagation(); onQuickAdd(day); }}
          className={cx("flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[hsl(var(--muted-foreground))] hover:bg-[hsl(var(--muted))] hover:text-[hsl(var(--foreground))] md:opacity-0 md:group-hover/day:opacity-100 md:focus-visible:opacity-100", open > 0 ? "" : "ml-auto")}
        >
          <Plus size={14} aria-hidden />
        </button>
      </div>
      <div className={cx("flex min-h-0 flex-col gap-0.5", isPast && "opacity-60")}>
        {visible.map((task) => (
          <TaskChip key={task.id} task={task} day={day} dragging={draggingId === task.id} onPointerDown={onChipPointerDown} onOpen={onOpenTask} />
        ))}
        {hidden > 0 && <span className="px-1 text-[11px] text-[hsl(var(--muted-foreground))]">+{hidden} más</span>}
      </div>
    </div>
  );
}
