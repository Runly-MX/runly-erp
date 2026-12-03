// Dialogs of the Data Designer: new entity and new relation. They only call the same helpers
// the list uses (addEntity / addField / updateField), so the draft stays the single source.
import { useEffect, useState } from "react";
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription, SelectField, TextField } from "@runly/ui";
import { Database, Link2, Tag } from "lucide-react";

export function NewEntityDialog({ open, onOpenChange, onCreate }) {
  const [label, setLabel] = useState("");
  useEffect(() => { if (open) setLabel(""); }, [open]);
  const submit = () => { if (label.trim()) { onCreate(label.trim()); onOpenChange(false); } };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader icon={Database}>
          <DialogTitle>Nueva entidad</DialogTitle>
          <DialogDescription>Una entidad es una tabla con sus campos, vistas y permisos.</DialogDescription>
        </DialogHeader>
        <TextField label="Nombre" icon={Tag} value={label} placeholder="Vehículo" autoFocus onChange={(e) => setLabel(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" disabled={!label.trim()} onClick={submit}>Crear</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// A relation is a field of the source entity that points to ONE record of the target:
// many records of the source -> one of the target. Nothing else is offered.
export function NewRelationDialog({ open, onOpenChange, entities, initialFrom, onCreate }) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [label, setLabel] = useState("");
  useEffect(() => {
    if (!open) return;
    setFrom(initialFrom && entities.some((e) => e.key === initialFrom) ? initialFrom : entities[0]?.key ?? "");
    setTo(""); setLabel("");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const options = entities.map((e) => ({ value: e.key, label: e.label || e.key }));
  const target = entities.find((e) => e.key === to);
  const ready = from && to && label.trim();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader icon={Link2}>
          <DialogTitle>Nueva relación</DialogTitle>
          <DialogDescription>Cada registro de la entidad de origen apunta a un registro de la entidad destino (muchos a uno).</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <SelectField label="Entidad de origen" options={options} value={from} onValueChange={setFrom} />
          <SelectField label="Apunta a" placeholder="Elige la entidad destino" options={options} value={to} onValueChange={(value) => { setTo(value); if (!label.trim()) setLabel(entities.find((e) => e.key === value)?.label ?? ""); }} />
          <TextField label="Nombre del campo" icon={Tag} value={label} placeholder={target?.label ?? "Cliente"} onChange={(e) => setLabel(e.target.value)} hint="Es la columna que guarda el vínculo en la entidad de origen." />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button type="button" disabled={!ready} onClick={() => { onCreate({ from, to, label: label.trim() }); onOpenChange(false); }}>Crear relación</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
