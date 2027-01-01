import { taskDropTarget } from '../lib/kanbanDrop.js'
import { useState } from 'react'
import {
  DndContext, closestCenter, PointerSensor, TouchSensor, KeyboardSensor,
  useSensor, useSensors, DragOverlay, useDroppable,
} from '@dnd-kit/core'
import {
  SortableContext, verticalListSortingStrategy, horizontalListSortingStrategy,
  useSortable, sortableKeyboardCoordinates, arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Plus, GripVertical, AlertCircle, CornerDownRight, Layers, Lock, RefreshCw, Paperclip, ArrowRight, ExternalLink } from 'lucide-react'
import {
  Input, Skeleton, RecordContextMenu,
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
} from '@runly/ui'
import { toast } from 'sonner'
import { useStatuses, useTasks, useMoveTask, useCreateTask, useReorderStatuses } from '../hooks/useProjectsData'
import { AssigneeAvatar, StackedAssignees } from '../lib/AssigneeChip.jsx'
import { SortableColumn, AddColumn, COLUMN_DRAG_PREFIX } from './KanbanColumnParts.jsx'
import { PRIORITY_COLORS, PRIORITY_CHIP, OVERDUE_CHIP } from '../lib/taskStyles.js'

const PRIORITY_LABELS = {
  URGENT: 'Urgente', HIGH: 'Alta', MEDIUM: 'Media', LOW: 'Baja', NONE: '',
}

function parseDateSafe(d) {
  if (!d) return null
  const str = String(d)
  const part = str.includes('T') ? str.slice(0, 10) : str
  return new Date(`${part}T12:00:00`)
}

// A finished task is never overdue, and one due today is overdue tomorrow.
function isOverdue(dueDate, done) {
  if (!dueDate || done) return false
  return parseDateSafe(dueDate) < new Date().setHours(0, 0, 0, 0)
}

function formatDate(d) {
  if (!d) return null
  return parseDateSafe(d).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })
}

function TaskCard({ task, done, onClick, isDragging, statuses, currentStatusId, onMove }) {
  const { listeners, setNodeRef, transform, transition } = useSortable({ id: task.id })
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  }
  const otherStatuses = statuses?.filter((s) => s.id !== currentStatusId) ?? []
  const menuItems = [
    { label: 'Abrir', icon: ExternalLink, onClick: () => onClick(task.id) },
    ...otherStatuses.map((s) => ({ label: `Mover a ${s.name}`, icon: ArrowRight, onClick: () => onMove(task.id, s.id) })),
  ]
  return (
    <RecordContextMenu items={menuItems} title={task.title}>
    <div
      ref={setNodeRef}
      style={style}
      className="group surface-card surface-lift relative cursor-pointer rounded-xl p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--brand-primary)"
      onClick={() => onClick(task.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick(task.id);
        }
      }}
      tabIndex={0}
      role="button"
    >
      {/* Grip handle: listeners only here so the card body stays scrollable on mobile */}
      <span
        {...listeners}
        // A held grip starts a drag; it must not also long-press open the card menu.
        onPointerDown={(e) => { listeners?.onPointerDown?.(e); e.stopPropagation(); }}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
        className="absolute right-1.5 top-1.5 rounded-md p-1.5 opacity-0 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-30 cursor-grab active:cursor-grabbing text-muted-foreground touch-none transition-opacity motion-reduce:transition-none"
        onClick={(e) => e.stopPropagation()}
      >
        <GripVertical size={14} />
      </span>
      <div className="min-w-0 pr-6">
        {(task.taskNumber != null || task.parentTaskId) && (
          <span className="mb-0.5 flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
            {task.parentTaskId && <CornerDownRight size={10} className="shrink-0" />}
            {task.taskNumber != null && `T-${task.taskNumber}`}
          </span>
        )}
        <span className="text-sm font-medium leading-snug line-clamp-2">{task.title}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {task.priority !== 'NONE' && (
          <span className={`${PRIORITY_CHIP} ${PRIORITY_COLORS[task.priority]}`}>
            {PRIORITY_LABELS[task.priority]}
          </span>
        )}
        {task._count?.subtasks > 0 && (
          <span className="flex items-center gap-0.5 text-xs text-muted-foreground">
            <Layers size={12} />
            {task._count.subtasks}
          </span>
        )}
        {task._count?.attachments > 0 && (
          <span className="flex items-center gap-0.5 text-xs text-muted-foreground">
            <Paperclip size={12} />
            {task._count.attachments}
          </span>
        )}
        {task.blockedBy?.length > 0 && (
          <span className="flex items-center gap-0.5 text-xs text-amber-500" title="Tarea bloqueada">
            <Lock size={11} />
          </span>
        )}
        {task.rrule && (
          <span className="flex items-center gap-0.5 text-xs text-indigo-400" title="Tarea recurrente">
            <RefreshCw size={11} />
          </span>
        )}
        <StackedAssignees assignees={task.assignees} fallback={task.assignee} />
        <div className="flex items-center gap-1 ml-auto">
          {task.startDate && (
            <span className="text-xs text-muted-foreground tabular-nums">{formatDate(task.startDate)}</span>
          )}
          {task.startDate && task.dueDate && (
            <span className="text-xs text-muted-foreground">→</span>
          )}
          {task.dueDate && (
            <span className={`text-xs tabular-nums ${isOverdue(task.dueDate, done) ? OVERDUE_CHIP : 'text-muted-foreground'}`}>
              {isOverdue(task.dueDate, done) && <AlertCircle size={10} className="inline mr-0.5" />}
              {formatDate(task.dueDate)}
            </span>
          )}
          {otherStatuses.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button"
                  className="md:hidden flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground p-0.5 rounded transition-colors"
                  onClick={(e) => e.stopPropagation()}
                  aria-label="Mover a columna"
                >
                  <ArrowRight size={12} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                <DropdownMenuLabel className="text-xs">Mover a</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {otherStatuses.map((s) => (
                  <DropdownMenuItem
                    key={s.id}
                    onSelect={() => onMove(task.id, s.id)}
                    className="text-sm gap-2"
                  >
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: s.color }} />
                    {s.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    </div>
    </RecordContextMenu>
  )
}

function TaskCardPreview({ task, done }) {
  return (
    <div className="surface-card rounded-xl p-3">
      {task.taskNumber != null && (
        <span className="text-[11px] text-muted-foreground tabular-nums block mb-0.5">T-{task.taskNumber}</span>
      )}
      <span className="text-sm font-medium leading-snug line-clamp-2">{task.title}</span>
      <div className="flex items-center gap-1.5 mt-2">
        {task.priority !== 'NONE' && (
          <span className={`${PRIORITY_CHIP} ${PRIORITY_COLORS[task.priority]}`}>
            {PRIORITY_LABELS[task.priority]}
          </span>
        )}
        {task._count?.subtasks > 0 && (
          <span className="flex items-center gap-0.5 text-xs text-muted-foreground">
            <Layers size={12} />
            {task._count.subtasks}
          </span>
        )}
        <StackedAssignees assignees={task.assignees} fallback={task.assignee} />
        {task.dueDate && (
          <span className={`text-xs ml-auto tabular-nums ${isOverdue(task.dueDate, done) ? OVERDUE_CHIP : 'text-muted-foreground'}`}>
            {formatDate(task.dueDate)}
          </span>
        )}
      </div>
    </div>
  )
}

function QuickCreateInput({ statusId, projectId, onDone }) {
  const [value, setValue] = useState('')
  const createTask = useCreateTask(projectId)
  function submit(e) {
    e.preventDefault()
    const title = value.trim()
    if (!title) return
    createTask.mutate({ title, statusId }, {
      onSuccess: () => { setValue(''); onDone() },
      onError: () => toast.error('No se pudo crear la tarea'),
    })
  }
  return (
    <form onSubmit={submit} className="mt-2">
      <Input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onDone()}
        placeholder="Nombre de la tarea..."
      />
    </form>
  )
}

function DroppableColumn({ id, taskIds, children }) {
  const { setNodeRef, isOver, over } = useDroppable({ id })
  // The column tray (KanbanColumnParts) tints itself while it holds this marker.
  const isTarget = isOver || taskIds.includes(over?.id)
  return (
    <div ref={setNodeRef} data-drop-target={isTarget || undefined} className="flex-1 space-y-2 min-h-30 overflow-y-auto p-1 -m-1">
      {children}
    </div>
  )
}

function BoardSkeleton() {
  return (
    <div className="flex gap-4 p-4 h-full overflow-hidden" aria-busy="true" aria-label="Cargando">
      {[3, 2, 4, 2].map((cards, column) => (
        <div key={column} className="w-72 shrink-0 space-y-2 rounded-2xl bg-[hsl(var(--foreground))]/[0.035] p-2">
          <Skeleton className="h-6 w-32" />
          {Array.from({ length: cards }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
        </div>
      ))}
    </div>
  )
}

export default function KanbanView({ projectId, onTaskClick, showSubtasks = false }) {
  const { data: statusesData, isLoading: statusesLoading } = useStatuses(projectId)
  const { data: tasksData, isLoading: tasksLoading } = useTasks(projectId, {
    ...(showSubtasks ? { include_subtasks: 'true' } : { parentTaskId: 'null' }),
  })
  const statuses = [...(statusesData?.data ?? statusesData ?? [])].sort((a, b) => a.position - b.position)
  const tasks = tasksData?.data ?? tasksData ?? []
  const moveTask = useMoveTask(projectId)
  const reorderStatuses = useReorderStatuses(projectId)
  const [activeId, setActiveId] = useState(null)
  const [quickCreate, setQuickCreate] = useState(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const tasksByStatus = {}
  for (const s of statuses) {
    tasksByStatus[s.id] = tasks
      .filter((t) => t.statusId === s.id)
      .sort((a, b) => a.position - b.position)
  }

  function handleDragStart({ active }) {
    setActiveId(active.id)
  }

  // Columns only collide with columns, tasks only with tasks and column drop zones.
  function collisionDetection(args) {
    const isColumn = String(args.active.id).startsWith(COLUMN_DRAG_PREFIX)
    const target = isColumn ? null : taskDropTarget(args, tasksByStatus)
    if (target) return target
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (c) => String(c.id).startsWith(COLUMN_DRAG_PREFIX) === isColumn,
      ),
    })
  }

  function handleColumnDragEnd(active, over) {
    const activeStatusId = String(active.id).slice(COLUMN_DRAG_PREFIX.length)
    const overStatusId = String(over.id).slice(COLUMN_DRAG_PREFIX.length)
    const oldIndex = statuses.findIndex((s) => s.id === activeStatusId)
    const newIndex = statuses.findIndex((s) => s.id === overStatusId)
    if (oldIndex === -1 || newIndex === -1) return
    reorderStatuses.mutate(arrayMove(statuses, oldIndex, newIndex).map((s) => s.id))
  }

  function handleDragEnd({ active, over }) {
    setActiveId(null)
    if (!over || active.id === over.id) return
    if (String(active.id).startsWith(COLUMN_DRAG_PREFIX)) {
      handleColumnDragEnd(active, over)
      return
    }
    const task = tasks.find((t) => t.id === active.id)
    if (!task) return

    const overTask = tasks.find((t) => t.id === over.id)
    const targetStatusId = overTask ? overTask.statusId : over.id
    const targetTasks = tasksByStatus[targetStatusId] ?? []
    const position = overTask
      ? targetTasks.findIndex((t) => t.id === over.id)
      : targetTasks.length

    moveTask.mutate(
      { taskId: task.id, statusId: targetStatusId, position },
      { onError: () => toast.error('No se pudo mover la tarea') },
    )
  }

  const activeIsColumn = String(activeId ?? '').startsWith(COLUMN_DRAG_PREFIX)
  const activeTask = activeId && !activeIsColumn ? tasks.find((t) => t.id === activeId) : null
  const activeColumn = activeIsColumn
    ? statuses.find((s) => `${COLUMN_DRAG_PREFIX}${s.id}` === activeId)
    : null

  if (statusesLoading || tasksLoading) return <BoardSkeleton />

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <div className="flex gap-4 p-4 h-full overflow-x-auto">
        <SortableContext
          items={statuses.map((s) => `${COLUMN_DRAG_PREFIX}${s.id}`)}
          strategy={horizontalListSortingStrategy}
        >
        {statuses.map((status) => {
          const colTasks = tasksByStatus[status.id] ?? []
          return (
            <SortableColumn key={status.id} status={status} count={colTasks.length} projectId={projectId}>
              <DroppableColumn id={status.id} taskIds={colTasks.map((t) => t.id)}>
                <SortableContext
                  items={colTasks.map((t) => t.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {colTasks.map((task) => (
                    <TaskCard
                      key={task.id}
                      task={task}
                      done={status.isDone}
                      onClick={onTaskClick}
                      isDragging={task.id === activeId}
                      statuses={statuses}
                      currentStatusId={status.id}
                      onMove={(taskId, targetStatusId) =>
                        moveTask.mutate(
                          { taskId, statusId: targetStatusId, position: (tasksByStatus[targetStatusId]?.length ?? 0) },
                          { onError: () => toast.error('No se pudo mover la tarea') },
                        )
                      }
                    />
                  ))}
                </SortableContext>
                {colTasks.length === 0 && quickCreate !== status.id && (
                  <div className="rounded-xl border border-dashed border-[hsl(var(--border))] px-3 py-4 text-center text-xs text-muted-foreground">
                    Arrastra una tarea aquí
                  </div>
                )}
                {quickCreate === status.id ? (
                  <QuickCreateInput
                    statusId={status.id}
                    projectId={projectId}
                    onDone={() => setQuickCreate(null)}
                  />
                ) : (
                  <button type="button"
                    onClick={() => setQuickCreate(status.id)}
                    className="w-full text-left text-xs text-muted-foreground hover:text-foreground hover:bg-[hsl(var(--foreground))]/[0.06] py-2 px-2 rounded-lg transition-colors motion-reduce:transition-none flex items-center gap-1"
                  >
                    <Plus size={12} />
                    Agregar tarea
                  </button>
                )}
              </DroppableColumn>
            </SortableColumn>
          )
        })}
        </SortableContext>
        <AddColumn projectId={projectId} />
      </div>
      <DragOverlay dropAnimation={{ duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' }}>
        {activeColumn && (() => {
          const colTasks = tasksByStatus[activeColumn.id] ?? []
          return (
            <div className="w-72 rotate-2 scale-[1.02] cursor-grabbing flex flex-col rounded-2xl shadow-2xl bg-background p-2 max-h-[75vh]">
              <div className="flex items-center gap-2 mb-2 px-2 pt-1.5">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: activeColumn.color }} />
                <span className="text-sm font-semibold text-foreground truncate flex-1">
                  {activeColumn.name}
                </span>
                <span className="rounded-md bg-[hsl(var(--foreground))]/[0.06] px-1.5 py-0.5 text-[11px] text-muted-foreground tabular-nums">{colTasks.length}</span>
              </div>
              <div className="space-y-2 overflow-hidden">
                {colTasks.slice(0, 6).map((t) => (
                  <TaskCardPreview key={t.id} task={t} done={activeColumn.isDone} />
                ))}
                {colTasks.length > 6 && (
                  <div className="text-xs text-muted-foreground px-1">+{colTasks.length - 6} mas</div>
                )}
                <div className="text-xs text-muted-foreground py-1 px-1 flex items-center gap-1">
                  <Plus size={12} />
                  Agregar tarea
                </div>
              </div>
            </div>
          )
        })()}
        {activeTask && (
          <div className="w-64 rotate-2 cursor-grabbing rounded-xl shadow-2xl backdrop-blur-xl">
            <TaskCardPreview task={activeTask} done={statuses.find((s) => s.id === activeTask.statusId)?.isDone} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}
