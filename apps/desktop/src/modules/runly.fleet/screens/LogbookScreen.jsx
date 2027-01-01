import { useState } from "react";
import { toLocalIso } from "@runly/core";
import { PageHeader } from "@runly/ui";
import { useLogActions } from "../components/logbook/LogActions.jsx";
import { LogbookPanel } from "../components/logbook/LogbookPanel.jsx";
import { useFleetLive } from "../hooks/useFleetLive.js";

// Who used each vehicle, how far it went and what it consumed.
export default function LogbookScreen() {
  useFleetLive();
  const { actions, dialog, edit } = useLogActions();
  // The current month; in its first days, also the previous one, so the page does not open empty.
  const [initialRange] = useState(() => {
    const today = toLocalIso();
    const start = today.slice(8) > "07" ? today : toLocalIso(new Date(Date.now() - 8 * 86_400_000));
    return { from: `${start.slice(0, 7)}-01`, to: today };
  });
  return (
    <div className="min-h-dvh space-y-5 p-4 md:p-6">
      <PageHeader title="Bitácora" description="Quién usó cada vehículo, cuánto recorrió y cuánto consumió." actions={actions} />
      <LogbookPanel initialRange={initialRange} onEdit={edit} />
      {dialog}
    </div>
  );
}
