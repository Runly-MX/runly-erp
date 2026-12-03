// The draft changed elsewhere while this editor held an older version: say so and let the person choose.
import { useMemo } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, Button } from "@runly/ui";
import { AlertTriangle } from "lucide-react";
import { diffDefinitions } from "@runly/module-compiler/browser";
import { DiffView } from "./DiffView";

export function DraftConflictDialog({ conflict, localDefinition, onUseServer, onKeepMine, onDownloadMine, onClose }) {
  const diff = useMemo(() => (conflict?.serverDefinition ? diffDefinitions(conflict.serverDefinition, localDefinition) : null), [conflict, localDefinition]);
  return (
    <Dialog open={Boolean(conflict)} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent size="lg">
        <DialogHeader icon={AlertTriangle}>
          <DialogTitle>El borrador cambió en otro lugar</DialogTitle>
          <DialogDescription>Alguien más (o tú en otra pestaña) guardó cambios después de que abriste este borrador. Nada se ha sobrescrito. Estas son las diferencias de tu versión frente a la del servidor.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] overflow-y-auto pr-1"><DiffView diff={diff} /></div>
        <DialogFooter className="flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={onDownloadMine}>Descargar mis cambios</Button>
          <Button type="button" variant="outline" onClick={onUseServer}>Usar la versión del servidor</Button>
          <Button type="button" onClick={onKeepMine}>Conservar mis cambios</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
