import { Fragment, useState } from "react";
import {
  Plus,
  MoreHorizontal,
  Check,
  Pencil,
  Users,
  Trash2,
  Upload,
} from "lucide-react";
import {
  Button,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  RecordContextMenu,
  Skeleton,
} from "@runly/ui";
import { useAuth } from "../../../auth/AuthProvider";
import MiniCalendar from "./MiniCalendar";
import { useCalendarStore } from "../stores/useCalendarStore";
import { useCalendars } from "../hooks/useCalendarData";
import { HOLIDAY_COUNTRIES } from "../lib/holidays";
import { CalendarIcon } from "../calendarIcons";
import GoogleCalendarConnectionCard from "./GoogleCalendarConnectionCard";
import GoogleCalendarCalendarPickerDialog from "./GoogleCalendarCalendarPickerDialog";
import ImportIcsDialog from "./ImportIcsDialog";
import {
  canCreateCalendar,
  canDeleteCalendar,
  canManageCalendar,
} from "../lib/calendar-screen-access";

function CalendarColorToggle({ color, checked, label, onChange }) {
  const actionLabel = checked ? "Ocultar" : "Mostrar";
  return (
    <button
      type="button"
      onClick={onChange}
      aria-label={`${actionLabel} calendario ${label}`}
      aria-pressed={checked}
      title={`${actionLabel} calendario ${label}`}
      className="w-4 h-4 shrink-0 rounded-sm flex items-center justify-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1"
      style={{
        backgroundColor: checked ? color : "transparent",
        border: `2px solid ${color}`,
      }}
    >
      {checked && <Check size={9} color="#fff" strokeWidth={3} />}
    </button>
  );
}

function CalendarItem({ cal, isActive, allIds, onToggle, actions = [] }) {
  const calColor = cal.color || "#6B46C1";
  return (
    <RecordContextMenu title={cal.name} items={actions}>
      <div className="group -mx-2 flex min-h-8 items-center gap-2 rounded-md px-2 transition-colors hover:bg-[color-mix(in_srgb,var(--brand-primary)_7%,transparent)]">
        <CalendarColorToggle
          color={calColor}
          checked={isActive}
          label={cal.name}
          onChange={() => onToggle(cal.id, allIds)}
        />
        {cal.icon && <CalendarIcon name={cal.icon} size={14} color={calColor} className="shrink-0" />}
        <button
          type="button"
          tabIndex={-1}
          title={cal.name}
          onClick={() => onToggle(cal.id, allIds)}
          className={`min-w-0 flex-1 truncate py-1.5 text-left text-[13px] ${isActive ? "text-[hsl(var(--foreground))]" : "text-[hsl(var(--muted-foreground))]"}`}
        >
          {cal.name}
        </button>
        {actions.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Acciones de ${cal.name}`}
                className="shrink-0 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
              >
                <MoreHorizontal aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              {actions.map(({ label, icon: Icon, onClick, variant }, i) => (
                <Fragment key={label}>
                  {variant && i > 0 ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuItem onClick={onClick} className={variant ? "text-destructive focus:text-destructive" : undefined}>
                    <Icon aria-hidden className={`mr-2 h-4 w-4 shrink-0 ${variant ? "" : "opacity-70"}`} />
                    {label}
                  </DropdownMenuItem>
                </Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </RecordContextMenu>
  );
}

const SECTION_TITLE = "mb-1 text-xs font-medium text-[hsl(var(--muted-foreground))]";

export default function CalendarLeftSidebar({
  onNewCalendar,
  onEditCalendar,
  onShareCalendar,
  onDeleteCalendar,
}) {
  const [googlePickerOpen, setGooglePickerOpen] = useState(false);
  const [icsImportOpen, setIcsImportOpen] = useState(false);
  const { userProfile } = useAuth();
  const {
    selectedDate,
    setSelectedDate,
    activeCalendarIds,
    toggleCalendarFilter,
    holidayCountries,
    toggleHolidayCountry,
  } = useCalendarStore();
  const { data, isLoading } = useCalendars();
  const owned = data?.owned ?? [];
  const shared = data?.shared ?? [];
  const allowCreateCalendar = canCreateCalendar(userProfile);

  const allIds = [...owned.map((c) => c.id), ...shared.map((c) => c.id)];

  function isActive(id) {
    return activeCalendarIds.length === 0 || activeCalendarIds.includes(id);
  }

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col overflow-y-auto border-r border-[hsl(var(--border))] max-sm:w-72 max-sm:bg-[hsl(var(--background))]">
      <div className="pt-3">
        <MiniCalendar
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
        />
      </div>

      <div className="flex-1 px-3 pt-3 pb-4">
        <div className="flex min-h-full flex-col">
          <section>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-xs font-medium text-[hsl(var(--muted-foreground))]">
                Mis calendarios
              </span>
              <Button
                onClick={onNewCalendar}
                variant="ghost"
                size="icon-sm"
                className="text-[hsl(var(--muted-foreground))]"
                title="Nuevo calendario"
                aria-label="Nuevo calendario"
                disabled={!allowCreateCalendar}
              >
                <Plus aria-hidden />
              </Button>
            </div>

            {isLoading && (
              Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="flex h-8 items-center gap-2"><Skeleton className="h-4 w-4 rounded-sm" /><Skeleton className="h-3 rounded" style={{ width: `${70 - i * 8}%` }} /></div>
              ))
            )}

            {owned.map((cal) => (
              <CalendarItem
                key={cal.id}
                cal={cal}
                isActive={isActive(cal.id)}
                allIds={allIds}
                onToggle={toggleCalendarFilter}
                actions={[
                  canManageCalendar(userProfile, "calendar.calendars.update") && { label: "Editar calendario", icon: Pencil, onClick: () => onEditCalendar?.(cal) },
                  canManageCalendar(userProfile, "calendar.share.manage") && { label: "Gestionar acceso", icon: Users, onClick: () => onShareCalendar?.(cal) },
                  canDeleteCalendar({ userProfile, calendar: cal }) && { label: "Eliminar calendario", icon: Trash2, variant: "destructive", onClick: () => onDeleteCalendar?.(cal) },
                ].filter(Boolean)}
              />
            ))}
          </section>

          {shared.length > 0 && (
            <section className="mt-4">
              <div className={SECTION_TITLE}>
                Compartidos
              </div>
              {shared.map((cal) => (
                <CalendarItem
                  key={cal.id}
                  cal={cal}
                  isActive={isActive(cal.id)}
                  allIds={allIds}
                  onToggle={toggleCalendarFilter}
                />
              ))}
            </section>
          )}

          <section className="mt-4">
            <div className={SECTION_TITLE}>
              Días festivos
            </div>
            {HOLIDAY_COUNTRIES.map((c) => (
              <CalendarItem
                key={c.code}
                cal={{ id: c.code, name: c.label, color: c.color }}
                isActive={holidayCountries.includes(c.code)}
                onToggle={toggleHolidayCountry}
              />
            ))}
          </section>

          <section className="mt-6 border-t border-[hsl(var(--border))] pt-4">
            <div className={SECTION_TITLE}>
              Integraciones
            </div>
            <GoogleCalendarConnectionCard
              onOpen={() => setGooglePickerOpen(true)}
            />
            <Button
              onClick={() => setIcsImportOpen(true)}
              variant="ghost"
              size="sm"
              className="mt-2 w-full justify-start text-[hsl(var(--muted-foreground))]"
            >
              <Upload aria-hidden />
              Importar archivo .ics
            </Button>
          </section>
        </div>
      </div>

      <GoogleCalendarCalendarPickerDialog
        open={googlePickerOpen}
        onClose={() => setGooglePickerOpen(false)}
      />

      <ImportIcsDialog
        open={icsImportOpen}
        onOpenChange={setIcsImportOpen}
      />
    </aside>
  );
}
