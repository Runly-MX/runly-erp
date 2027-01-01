import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import {
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import { Button, ConfirmDialog } from "@runly/ui";
import { toast } from "sonner";
import { useCalendarStore } from "../stores/useCalendarStore";
import CalendarToolbar from "../components/CalendarToolbar";
import { useCalendarRoomReservation } from "../components/CalendarRoomReservation";
import CalendarLeftSidebar from "../components/CalendarLeftSidebar";
import CalendarRightSidebar from "../components/CalendarRightSidebar";
import MonthView from "../components/MonthView";
import WeekGridView from "../components/WeekGridView";
import TimeGrid from "../components/TimeGrid";
import { CalendarContextMenu } from "../components/CalendarContextMenu";
import AgendaView from "../components/AgendaView";
import DayAgendaSheet from "../components/DayAgendaSheet";
import EventDetailModal, { EventDetailPanel } from "../components/EventDetailModal";
import EventFormModal from "../components/EventFormModal";
import CalendarFormModal from "../components/CalendarFormModal";
import CalendarShareModal from "../components/CalendarShareModal";
import { useDeleteCalendar, useCalendarEvent } from "../hooks/useCalendarData";
import { toLocalIso } from "../../../lib/localDate.js";
import { weekDates, weekStartOf } from "../lib/week-grid";
import { useMiraiRecordContext } from "../../runly.chat/lib/miraiPageContext";

function useNarrow(breakpoint = 640) {
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < breakpoint,
  );
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const fn = (e) => setNarrow(e.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, [breakpoint]);
  return narrow;
}

export default function CalendarScreen() {
  const {
    activeView,
    setActiveView,
    selectedDate,
    setSelectedDate,
    leftSidebarOpen,
    rightSidebarOpen,
    toggleLeftSidebar,
    toggleRightSidebar,
  } = useCalendarStore();

  const isNarrow = useNarrow();
  const roomReservation = useCalendarRoomReservation(selectedDate);
  // From this width the event detail opens as a side panel that pushes the grid.
  const isWide = !useNarrow(1024);

  const [searchParams, setSearchParams] = useSearchParams();

  // Capture the deep-link event ID before clearing the URL param.
  const [deepLinkEventId] = useState(() => {
    const open = searchParams.get("open");
    if (typeof open === "string" && open.startsWith("event:")) {
      return open.slice("event:".length) || null;
    }
    return null;
  });

  // Clear ?open from the URL immediately so back-navigation doesn't re-trigger the modal.
  useEffect(() => {
    if (searchParams.has("open")) {
      setSearchParams({}, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { data: deepLinkEventData, isError: deepLinkEventError } = useCalendarEvent(deepLinkEventId);

  // Open the modal immediately with a loading skeleton so the user sees feedback at once.
  useEffect(() => {
    if (!deepLinkEventId) return;
    setDetailEvent({ id: deepLinkEventId, _isLoading: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Replace the loading skeleton with real event data once it arrives.
  useEffect(() => {
    if (!deepLinkEventId || !deepLinkEventData) return;
    const event = deepLinkEventData?.data ?? deepLinkEventData;
    if (event?.id) {
      setDetailEvent(event);
    }
  }, [deepLinkEventId, deepLinkEventData]);

  // Close the loading modal and show an error toast if the event no longer exists.
  useEffect(() => {
    if (!deepLinkEventId || !deepLinkEventError) return;
    setDetailEvent(null);
    toast.error("El evento no existe o ya fue eliminado.");
  }, [deepLinkEventId, deepLinkEventError]);

  // Close both sidebars when the window becomes narrow
  const prevNarrow = useRef(isNarrow);
  useEffect(() => {
    if (isNarrow && !prevNarrow.current) {
      if (leftSidebarOpen) toggleLeftSidebar();
      if (rightSidebarOpen) toggleRightSidebar();
    }
    prevNarrow.current = isNarrow;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNarrow]);

  // Close both sidebars on mount when starting out narrow — the sidebar
  // open/closed flags persist across reloads (useCalendarStore), so on a
  // mobile load/reload the transition effect above never fires (isNarrow
  // was already true at mount, no false->true edge to catch) and the
  // persisted-open sidebars would render as full-screen overlays instead
  // of the calendar.
  useEffect(() => {
    if (isNarrow) {
      if (leftSidebarOpen) toggleLeftSidebar();
      if (rightSidebarOpen) toggleRightSidebar();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Phones always open on the week grid (the 30-day month is too dense there);
  // switching views during the visit still works. Desktop keeps the persisted view.
  useEffect(() => {
    if (isNarrow && activeView !== "week") setActiveView("week");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNarrow]);

  const [detailEvent, setDetailEvent] = useState(null);
  useMiraiRecordContext({
    recordType: "event",
    recordId: detailEvent?._isLoading || detailEvent?._holiday ? undefined : detailEvent?.id,
    label: detailEvent?.title,
  });
  const [agendaDate, setAgendaDate] = useState(null);
  const [formState, setFormState] = useState(null);
  const [calendarForm, setCalendarForm] = useState(null);
  const [shareCalendar, setShareCalendar] = useState(null);
  const [deleteCalendarTarget, setDeleteCalendarTarget] = useState(null);
  const deleteCalendarMutation = useDeleteCalendar();

  function openNewEvent(dateStr = selectedDate, time) {
    setSelectedDate(dateStr);
    setFormState({ _isNew: true, defaultTime: time });
  }

  const showDay = (dateStr) => { setSelectedDate(dateStr); setActiveView("day"); };
  const shownDay = selectedDate || toLocalIso();

  function openEditEvent(event) {
    setDetailEvent(null);
    setFormState(event);
  }

  async function handleConfirmDeleteCalendar() {
    if (!deleteCalendarTarget?.id) return;

    try {
      await deleteCalendarMutation.mutateAsync(deleteCalendarTarget.id);
      toast.success("Calendario eliminado");
      setDeleteCalendarTarget(null);
    } catch (err) {
      toast.error(err?.message || "No se pudo eliminar el calendario");
    }
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top toolbar row */}
      <div className="flex items-center gap-1 border-b border-[hsl(var(--border))] shrink-0">
        <Button
          variant="ghost"
          size="icon"
          onClick={toggleLeftSidebar}
          className="ml-2 hidden shrink-0 sm:inline-flex"
          aria-pressed={leftSidebarOpen}
          title={leftSidebarOpen ? "Ocultar calendarios" : "Mostrar calendarios"}
          aria-label={leftSidebarOpen ? "Ocultar calendarios" : "Mostrar calendarios"}
        >
          {leftSidebarOpen ? (
            <PanelLeftClose aria-hidden />
          ) : (
            <PanelLeftOpen aria-hidden />
          )}
        </Button>

        <div className="flex-1 min-w-0">
          <CalendarToolbar onNewEvent={() => openNewEvent()} onToggleSidebar={toggleLeftSidebar} onReserveRoom={roomReservation.available ? roomReservation.open : null} />
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggleRightSidebar}
          className="mr-2 hidden shrink-0 sm:inline-flex"
          aria-pressed={rightSidebarOpen}
          title={rightSidebarOpen ? "Ocultar el panel del día" : "Mostrar el panel del día"}
          aria-label={rightSidebarOpen ? "Ocultar el panel del día" : "Mostrar el panel del día"}
        >
          {rightSidebarOpen ? (
            <PanelRightClose aria-hidden />
          ) : (
            <PanelRightOpen aria-hidden />
          )}
        </Button>
      </div>

      {/* Main area */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Left sidebar — inline on desktop, overlay on narrow */}
        {leftSidebarOpen && (
          <>
            {isNarrow && (
              <div
                className="absolute inset-0 z-40 bg-black/40"
                onClick={toggleLeftSidebar}
              />
            )}
            <div
              className={
                isNarrow ? "absolute left-0 top-0 bottom-0 z-50 shadow-xl" : ""
              }
            >
              <CalendarLeftSidebar
                onNewCalendar={() => setCalendarForm(true)}
                onEditCalendar={(cal) => setCalendarForm(cal)}
                onShareCalendar={(cal) => setShareCalendar(cal)}
                onDeleteCalendar={(cal) => setDeleteCalendarTarget(cal)}
              />
            </div>
          </>
        )}

        <CalendarContextMenu
          onOpenEvent={setDetailEvent}
          onEditEvent={openEditEvent}
          onNewEvent={openNewEvent}
          onOpenDay={showDay}
          onOpenWeek={(dateStr) => { setSelectedDate(dateStr); setActiveView("week"); }}
        >
          <div className="flex min-w-0 flex-1 overflow-hidden">
            {activeView === "month" && (
              <MonthView
                onEventClick={setDetailEvent}
                onDayClick={(dateStr) => { if (isNarrow) setAgendaDate(dateStr); }}
                onNewEvent={openNewEvent}
                onShowDay={(dateStr) => (isNarrow ? setAgendaDate(dateStr) : showDay(dateStr))}
              />
            )}
            {activeView === "week" && isNarrow && (
              <WeekGridView
                onEventClick={setDetailEvent}
                onDayClick={(dateStr) => { setSelectedDate(dateStr); setAgendaDate(dateStr); }}
                onNewEvent={openNewEvent}
              />
            )}
            {activeView === "week" && !isNarrow && <TimeGrid key="week" days={weekDates(weekStartOf(shownDay))} onEventClick={setDetailEvent} onNewEvent={openNewEvent} />}
            {activeView === "day" && <TimeGrid key="day" days={[shownDay]} onEventClick={setDetailEvent} onNewEvent={openNewEvent} />}
            {activeView === "agenda" && <AgendaView onEventClick={setDetailEvent} onNewEvent={() => openNewEvent()} />}
          </div>
        </CalendarContextMenu>

        {isWide && detailEvent && (
          <EventDetailPanel
            event={detailEvent}
            onClose={() => setDetailEvent(null)}
            onEdit={openEditEvent}
            canEdit
            canDelete
          />
        )}

        {/* Right sidebar — inline on desktop, overlay on narrow; the event panel takes its place while open */}
        {rightSidebarOpen && !(isWide && detailEvent) && (
          <>
            {isNarrow && (
              <div
                className="absolute inset-0 z-40 bg-black/40"
                onClick={toggleRightSidebar}
              />
            )}
            <div
              className={
                isNarrow ? "absolute right-0 top-0 bottom-0 z-50 shadow-xl" : ""
              }
            >
              <CalendarRightSidebar onNewEvent={() => openNewEvent()} onEventClick={setDetailEvent} />
            </div>
          </>
        )}
      </div>

      {isNarrow && (
        <DayAgendaSheet
          dateStr={agendaDate}
          onClose={() => setAgendaDate(null)}
          onChangeDate={(dateStr) => { setAgendaDate(dateStr); setSelectedDate(dateStr); }}
          onEventClick={(ev) => { setAgendaDate(null); setDetailEvent(ev); }}
          onNewEvent={(dateStr) => {
            setAgendaDate(null);
            openNewEvent(dateStr);
          }}
        />
      )}

      {/* Modals */}
      {detailEvent && !isWide && (
        <EventDetailModal
          event={detailEvent}
          onClose={() => setDetailEvent(null)}
          onEdit={openEditEvent}
          canEdit
          canDelete
        />
      )}

      {formState !== null && (
        <EventFormModal
          event={formState?._isNew ? undefined : formState}
          defaultDate={formState?._isNew ? selectedDate : undefined}
          defaultTime={formState?._isNew ? formState.defaultTime : undefined}
          onClose={() => setFormState(null)}
          onSaved={() => setFormState(null)}
        />
      )}

      {calendarForm !== null && (
        <CalendarFormModal
          calendar={calendarForm === true ? undefined : calendarForm}
          onClose={() => setCalendarForm(null)}
        />
      )}

      {shareCalendar && (
        <CalendarShareModal
          calendar={shareCalendar}
          onClose={() => setShareCalendar(null)}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleteCalendarTarget)}
        onOpenChange={(v) => !v && setDeleteCalendarTarget(null)}
        title="Eliminar calendario"
        description="Se eliminarán permanentemente todos los eventos de este calendario. Esta acción no se puede deshacer."
        detail={deleteCalendarTarget?.name}
        confirmLabel="Eliminar"
        onConfirm={handleConfirmDeleteCalendar}
        loading={deleteCalendarMutation.isPending}
      />
      {roomReservation.dialog}
    </div>
  );
}
