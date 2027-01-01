import { useState } from "react";
import { Button } from "@runly/ui";
import { Fuel, Gauge, KeyRound } from "lucide-react";
import { useLogPermissions } from "../../hooks/useFleetLog.js";
import { LogEntryDialog } from "./LogEntryDialog.jsx";

// The capture buttons and the one dialog that creates and corrects entries.
// Returns { actions, dialog, edit } so each page places the buttons where it needs.
export function useLogActions({ vehicleId = null } = {}) {
  const can = useLogPermissions();
  const [state, setState] = useState({ open: false, kind: "fuel", entry: null });
  const create = (kind) => setState({ open: true, kind, entry: null });
  const edit = (entry) => setState({ open: true, kind: entry.kind, entry });
  const actions = can.create ? (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" onClick={() => create("reading")}><Gauge className="mr-2 h-4 w-4" />Anotar odómetro</Button>
      <Button variant="outline" onClick={() => create("trip")}><KeyRound className="mr-2 h-4 w-4" />Dar salida</Button>
      <Button onClick={() => create("fuel")}><Fuel className="mr-2 h-4 w-4" />Registrar carga</Button>
    </div>
  ) : null;
  const dialog = <LogEntryDialog {...state} vehicleId={vehicleId} onOpenChange={(open) => setState((s) => ({ ...s, open }))} />;
  return { actions, dialog, edit };
}
