import { useState, useMemo } from "react";
import {
  SearchInput,
  EmptyState,
  SelectField,
  ConfirmDialog,
  Checkbox,
  Skeleton,
  Table,
  TableHeader,
  TableBody,
  ColumnResizeHandle,
  useColumnResize,
} from "@runly/ui";
import { ChevronRight, CornerDownRight, Trash2, X, Lock, RefreshCw, Paperclip } from "lucide-react";
import { toast } from "sonner";
import {
  useStatuses,
  useTasks,
  useBulkUpdateTasks,
  useBulkDeleteTasks,
  useProjectMembers,
} from "../hooks/useProjectsData";
import { personName, AssigneeChip, StackedAssignees } from "../lib/AssigneeChip.jsx";
import { PRIORITY_COLORS, PRIORITY_CHIP, OVERDUE_CHIP } from "../lib/taskStyles.js";

const PRIORITY_OPTIONS = [
  { value: "__all__", label: "Todas" },
  { value: "URGENT", label: "Urgente" },
  { value: "HIGH", label: "Alta" },
  { value: "MEDIUM", label: "Media" },
  { value: "LOW", label: "Baja" },
  { value: "NONE", label: "Normal" },
];

const PRIORITY_BADGE = {
  URGENT: { label: "Urgente", cls: PRIORITY_COLORS.URGENT },
  HIGH: { label: "Alta", cls: PRIORITY_COLORS.HIGH },
  MEDIUM: { label: "Media", cls: PRIORITY_COLORS.MEDIUM },
  LOW: { label: "Baja", cls: PRIORITY_COLORS.LOW },
  NONE: { label: "Normal", cls: "bg-muted text-muted-foreground" },
};

function parseDateSafe(d) {
  if (!d) return null;
  const str = String(d);
  const part = str.includes("T") ? str.slice(0, 10) : str;
  return new Date(`${part}T12:00:00`);
}

// A finished task is never overdue, and one due today is overdue tomorrow.
function isOverdue(dueDate, done) {
  if (!dueDate || done) return false;
  return parseDateSafe(dueDate) < new Date().setHours(0, 0, 0, 0);
}

function formatDate(d) {
  if (!d) return "—";
  return parseDateSafe(d).toLocaleDateString("es-MX", {
    day: "numeric",
    month: "short",
  });
}

export default function ListView({
  projectId,
  onTaskClick,
  showSubtasks = false,
}) {
  const { data: statusesData } = useStatuses(projectId);
  const { data: tasksData, isLoading } = useTasks(projectId, {
    ...(showSubtasks ? { include_subtasks: "true" } : { parentTaskId: "null" }),
  });
  const statuses = statusesData?.data ?? statusesData ?? [];
  const tasks = tasksData?.data ?? tasksData ?? [];

  const resize = useColumnResize(`projects-list-${projectId}`);
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("__all__");
  const [filterPriority, setFilterPriority] = useState("__all__");
  const { data: membersData } = useProjectMembers(projectId);
  const members = membersData?.data ?? membersData ?? [];

  const [selectedIds, setSelectedIds] = useState(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const bulkUpdate = useBulkUpdateTasks(projectId);
  const bulkDelete = useBulkDeleteTasks(projectId);

  const statusMap = useMemo(() => {
    const m = {};
    for (const s of statuses) m[s.id] = s;
    return m;
  }, [statuses]);

  const filtered = useMemo(() => {
    let list = tasks;
    if (search) {
      const q = search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      list = list.filter((t) => t.title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(q));
    }
    if (filterStatus && filterStatus !== "__all__")
      list = list.filter((t) => t.statusId === filterStatus);
    if (filterPriority && filterPriority !== "__all__")
      list = list.filter((t) => t.priority === filterPriority);
    return list.sort((a, b) => {
      const sA = statusMap[a.statusId]?.position ?? 0;
      const sB = statusMap[b.statusId]?.position ?? 0;
      if (sA !== sB) return sA - sB;
      return a.position - b.position;
    });
  }, [tasks, search, filterStatus, filterPriority, statusMap]);

  function toggleRow(id) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selectedIds.size === filtered.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((t) => t.id)));
    }
  }

  function clearSelection() {
    setSelectedIds(new Set());
  }

  function handleBulkDelete() {
    bulkDelete.mutate(
      { taskIds: [...selectedIds] },
      {
        onSuccess: () => {
          clearSelection();
          setBulkDeleteOpen(false);
        },
        onError: () => toast.error("No se pudo eliminar las tareas"),
      },
    );
  }

  function handleBulkStatus(statusId) {
    if (!statusId || statusId === "") return;
    bulkUpdate.mutate(
      { taskIds: [...selectedIds], patch: { statusId } },
      {
        onSuccess: clearSelection,
        onError: () => toast.error("No se pudo actualizar las tareas"),
      },
    );
  }

  function handleBulkAssign(assigneeId) {
    if (!assigneeId || assigneeId === "") return;
    bulkUpdate.mutate(
      { taskIds: [...selectedIds], patch: { assigneeId } },
      {
        onSuccess: clearSelection,
        onError: () => toast.error("No se pudo asignar las tareas"),
      },
    );
  }

  function handleBulkPriority(priority) {
    if (!priority || priority === "") return;
    bulkUpdate.mutate(
      { taskIds: [...selectedIds], patch: { priority } },
      {
        onSuccess: clearSelection,
        onError: () => toast.error("No se pudo cambiar la prioridad"),
      },
    );
  }

  return (
    <>
      <div className="flex flex-col h-full overflow-hidden relative">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-border shrink-0 flex-wrap">
          <SearchInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar tareas..."
            className="w-48"
          />
          <SelectField
            value={filterStatus}
            onValueChange={setFilterStatus}
            options={[
              { value: "__all__", label: "Estado: Todos" },
              ...statuses.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
          <SelectField
            value={filterPriority}
            onValueChange={setFilterPriority}
            options={PRIORITY_OPTIONS.map((o) => ({
              value: o.value,
              label:
                o.value !== "__all__"
                  ? `Prioridad: ${o.label}`
                  : "Prioridad: Todas",
            }))}
          />
        </div>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
          {isLoading && (
            <div aria-busy="true" aria-label="Cargando" className="surface-card space-y-2 rounded-xl p-3">
              {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-11" />)}
            </div>
          )}
          {!isLoading && filtered.length === 0 && (
            <EmptyState
              title="Sin tareas"
              description="No hay tareas que coincidan con los filtros."
            />
          )}
          {/* The card is the scroll box (not Table's wrapper), so the header can stick to it. */}
          {filtered.length > 0 && (
            <div className="surface-card min-h-0 overflow-auto rounded-xl [&>div]:overflow-visible">
            <Table className="text-sm" {...resize.tableProps(["select", "task", "assignee", "priority", "start", "due", "status"])}>
              <TableHeader className="sticky top-0 bg-[hsl(var(--background))]/90 backdrop-blur border-b border-border z-10">
                <tr>
                  <th className="px-3 py-2 w-8" {...resize.headerProps("select")}>
                    <Checkbox
                      checked={
                        filtered.length > 0 &&
                        selectedIds.size === filtered.length
                      }
                      onCheckedChange={toggleAll}
                    />
                  </th>
                  <th className="relative text-left px-4 py-2 text-xs font-medium text-muted-foreground" {...resize.headerProps("task")}>
                    Tarea
                  <ColumnResizeHandle {...resize.handleProps("task")} />
                  </th>
                  <th className="relative text-left px-3 py-2 text-xs font-medium text-muted-foreground w-36" {...resize.headerProps("assignee")}>
                    Asignado
                  <ColumnResizeHandle {...resize.handleProps("assignee")} />
                  </th>
                  <th className="relative text-left px-3 py-2 text-xs font-medium text-muted-foreground w-24" {...resize.headerProps("priority")}>
                    Prioridad
                  <ColumnResizeHandle {...resize.handleProps("priority")} />
                  </th>
                  <th className="relative text-left px-3 py-2 text-xs font-medium text-muted-foreground w-24" {...resize.headerProps("start")}>
                    Inicio
                  <ColumnResizeHandle {...resize.handleProps("start")} />
                  </th>
                  <th className="relative text-left px-3 py-2 text-xs font-medium text-muted-foreground w-24" {...resize.headerProps("due")}>
                    Vence
                  <ColumnResizeHandle {...resize.handleProps("due")} />
                  </th>
                  <th className="relative text-left px-3 py-2 text-xs font-medium text-muted-foreground w-40" {...resize.headerProps("status")}>
                    Estado
                  <ColumnResizeHandle {...resize.handleProps("status")} />
                  </th>
                </tr>
              </TableHeader>
              <TableBody>
                {filtered.map((task) => {
                  const status = statusMap[task.statusId];
                  const priority =
                    PRIORITY_BADGE[task.priority] ?? PRIORITY_BADGE.NONE;
                  const overdue = isOverdue(task.dueDate, status?.isDone);
                  return (
                    <tr
                      key={task.id}
                      onClick={() => onTaskClick(task.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onTaskClick(task.id);
                        }
                      }}
                      tabIndex={0}
                      role="button"
                      className="border-b border-border last:border-0 hover:bg-[var(--brand-primary)]/[0.06] focus-visible:outline-none focus-visible:bg-[var(--brand-primary)]/[0.06] cursor-pointer transition-colors motion-reduce:transition-none"
                    >
                      <td
                        className="px-3 py-3 w-8"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={selectedIds.has(task.id)}
                          onCheckedChange={() => toggleRow(task.id)}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div
                          className={[
                            "flex items-center gap-2",
                            task.parentTaskId
                              ? "pl-5"
                              : "",
                          ].join(" ")}
                        >
                          {task.parentTaskId && (
                            <CornerDownRight
                              size={10}
                              className="text-indigo-400/70 shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            {task.taskNumber != null && (
                              <span className="text-[11px] text-muted-foreground tabular-nums block">
                                T-{task.taskNumber}
                              </span>
                            )}
                            <span className="truncate max-w-sm block">
                              {task.title}
                            </span>
                            {task.parent && (
                              <span className="text-[10px] text-muted-foreground truncate block">
                                {task.parent.title}
                              </span>
                            )}
                          </div>
                          {task._count?.subtasks > 0 && (
                            <span className="text-xs text-muted-foreground shrink-0">
                              ({task._count.subtasks})
                            </span>
                          )}
                          {task._count?.attachments > 0 && (
                            <span className="flex items-center gap-0.5 text-xs text-muted-foreground shrink-0">
                              <Paperclip size={11} />
                              {task._count.attachments}
                            </span>
                          )}
                          {task.blockedBy?.length > 0 && (
                            <Lock size={11} className="text-amber-500 shrink-0" title="Tarea bloqueada" />
                          )}
                          {task.rrule && (
                            <RefreshCw size={11} className="text-indigo-400 shrink-0" title="Tarea recurrente" />
                          )}
                          <ChevronRight
                            size={14}
                            className="ml-auto text-muted-foreground shrink-0"
                          />
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <StackedAssignees
                          assignees={task.assignees}
                          fallback={task.assignee}
                        />
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`${PRIORITY_CHIP} ${priority.cls}`}
                        >
                          {priority.label}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-xs text-muted-foreground tabular-nums">
                        {formatDate(task.startDate)}
                      </td>
                      <td
                        className="px-3 py-3 text-xs text-muted-foreground tabular-nums"
                      >
                        <span className={overdue ? OVERDUE_CHIP : undefined}>{formatDate(task.dueDate)}</span>
                      </td>
                      <td className="px-3 py-3">
                        {status && (
                          <span
                            className="text-xs rounded-full px-2 py-0.5 border whitespace-nowrap"
                            style={{
                              borderColor: `${status.color}50`,
                              color: status.color,
                            }}
                          >
                            {status.name}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </TableBody>
            </Table>
            </div>
          )}
        </div>

        {/* Floating bulk action bar */}
        {selectedIds.size > 0 && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-wrap items-center justify-center gap-2 bg-background border border-border rounded-lg shadow-lg px-4 py-2.5 text-sm max-w-[calc(100%-2rem)]">
            <span className="text-muted-foreground mr-1 shrink-0">
              {selectedIds.size} tarea{selectedIds.size !== 1 ? "s" : ""}
            </span>
            <SelectField
              value=""
              onValueChange={handleBulkStatus}
              options={[
                { value: "", label: "Cambiar estado" },
                ...statuses.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
            <SelectField
              value=""
              onValueChange={handleBulkAssign}
              options={[
                { value: "", label: "Asignar" },
                ...members.map((m) => {
                  const u = m.user ?? m;
                  return {
                    value: m.userId ?? u.id,
                    label:
                      personName(u) ||
                      u.id,
                  };
                }),
              ]}
            />
            <SelectField
              value=""
              onValueChange={handleBulkPriority}
              options={[
                { value: "", label: "Prioridad" },
                { value: "URGENT", label: "Urgente" },
                { value: "HIGH", label: "Alta" },
                { value: "MEDIUM", label: "Media" },
                { value: "LOW", label: "Baja" },
                { value: "NONE", label: "Normal" },
              ]}
            />
            <button type="button"
              onClick={() => setBulkDeleteOpen(true)}
              className="flex items-center gap-1 text-destructive hover:text-destructive/80 transition-colors px-2 py-1 rounded hover:bg-destructive/10"
            >
              <Trash2 size={13} />
              Eliminar
            </button>
            <button type="button"
              onClick={clearSelection}
              className="text-muted-foreground hover:text-foreground transition-colors"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        title={`Eliminar ${selectedIds.size} tarea${selectedIds.size !== 1 ? "s" : ""}`}
        description="Esta acción eliminará las tareas seleccionadas y sus subtareas. No se puede deshacer."
        confirmLabel="Eliminar"
        onConfirm={handleBulkDelete}
      />
    </>
  );
}
