// Widget board with its "Personalizar" bar, shared by the classic Home and "Mi espacio".
import { useMemo, useState } from "react";
import { Skeleton } from "@runly/ui";
import { addWidget, availableWidgets, moveWidget, removeWidget, resolveShown, sizeOf, withShown, withSize } from "../../lib/homeWidgets";
import { useHomeWidgetPrefs } from "../../hooks/useHomeWidgetPrefs";
import { useContributedWidgets } from "../../hooks/useContributedWidgets";
import { usePendingWidgetAccess } from "../../hooks/usePendingWidgetAccess";
import { HomeWidgetBoard, HomeWidgetEditBar } from "./HomeWidgetBoard";
import { HOME_WIDGETS } from "./widgets/registry";

// `reserveSpace`: show a skeleton while the preference loads so the board does not push the page down.
export function HomeWidgetsSection({ modulesByKey, where = "Inicio", reserveSpace = false, toolbarStart = null }) {
  const widgetPrefs = useHomeWidgetPrefs();
  const contributedWidgets = useContributedWidgets();
  const pendingAccess = usePendingWidgetAccess();
  const offeredWidgets = useMemo(
    () => availableWidgets([...HOME_WIDGETS, ...contributedWidgets], modulesByKey.keys(), pendingAccess),
    [modulesByKey, contributedWidgets, pendingAccess],
  );
  const [editing, setEditing] = useState(false);
  const shownIds = useMemo(() => resolveShown(widgetPrefs.pref, offeredWidgets.map((w) => w.id)), [widgetPrefs.pref, offeredWidgets]);
  const widgetsById = useMemo(() => new Map(offeredWidgets.map((w) => [w.id, w])), [offeredWidgets]);
  const shownWidgets = shownIds.map((id) => widgetsById.get(id));
  const trayWidgets = offeredWidgets.filter((w) => !shownIds.includes(w.id));
  // Every change saves the full shown list (this also migrates older preferences).
  const saveShown = (ids) => widgetPrefs.save((current) => withShown(current, ids));

  if (widgetPrefs.isLoading) {
    if (!reserveSpace) return null;
    return (
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">
        {[0, 1, 2].map((n) => <Skeleton key={n} className="h-60 w-full rounded-2xl" />)}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {offeredWidgets.length > 0 && (
        <HomeWidgetEditBar
          editing={editing}
          onToggle={() => setEditing((value) => !value)}
          tray={trayWidgets}
          onAdd={(id) => saveShown(addWidget(shownIds, id))}
          where={where}
          start={toolbarStart}
        />
      )}
      <HomeWidgetBoard
        widgets={shownWidgets}
        modulesByKey={modulesByKey}
        sizeOfId={(id) => sizeOf(widgetPrefs.pref, id)}
        editing={editing}
        onEdit={() => setEditing(true)}
        onReorder={(from, to) => saveShown(moveWidget(shownIds, from, to))}
        onRemove={(id) => saveShown(removeWidget(shownIds, id))}
        onResize={(id, size) => widgetPrefs.save((current) => withShown(withSize(current, id, size), resolveShown(current, offeredWidgets.map((w) => w.id))))}
      />
    </div>
  );
}
