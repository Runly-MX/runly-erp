import { useMutation } from "@tanstack/react-query";
import { Alert, AlertDescription, SectionCard, SegmentedControl, StatusPill } from "@runly/ui";
import { Building2 } from "lucide-react";
import { toast } from "sonner";
import { runly } from "../../../../lib/runly.js";
import { usd } from "./useAiAdmin.js";
import {guardNavigation} from '../../../../lib/navigation-guard.js';

// How the active company uses generative AI (MirAI 2.0 D-MT): the instance's shared configuration, its own
// keys/budget/models, or none. Changing it applies to new requests at once; history, search, OCR and queries stay.
export function AiCompanyMode({ data, token, onData }) {
  const p = data.policy;
  const save = useMutation({
    mutationFn: (mode) => runly.aiAdmin.company.save(mode, mode === "custom" ? data.settings : undefined, token,data.diagnostics?.revision),
    onSuccess: (next) => { onData(next); toast.success("Modo de IA de la empresa actualizado."); },
    onError: (e) => toast.error(e.message),
  });
  const options = [
    { value: "inherit", label: "Heredar", disabled: !p.canInherit },
    { value: "custom", label: "Propia", disabled: !p.allowCustom },
    { value: "disabled", label: "Desactivada" },
  ];
  const mode = data.mode;
  const effective = data.effective;
  return (
    <SectionCard title="IA generativa de esta empresa" icon={Building2} description="Sin IA generativa, Runly conserva todas sus funciones: consultas, historial, archivos y reconocimiento de texto.">
      <div className="space-y-3">
        <StatusPill tone={effective.source === "disabled" ? "neutral" : "success"}>{effective.source === "custom" ? "Configuración propia" : effective.source === "inherit" ? "Configuración heredada de la instancia" : "IA generativa desactivada"}</StatusPill>
        <SegmentedControl ariaLabel="Modo de IA de la empresa" value={mode} onChange={(v) => v !== mode && guardNavigation(()=>save.mutate(v))} options={options} variant="subtle" />
        {!p.instanceEnabled && <Alert variant="warning"><AlertDescription>La instancia tiene la IA generativa apagada: ninguna empresa puede usarla.</AlertDescription></Alert>}
        {mode === "inherit" && (
          <p className="text-sm text-[hsl(var(--muted-foreground))]">
            Esta empresa usa la configuración compartida de la instancia{data.inherited.gatewayLabel ? ` (${data.inherited.gatewayLabel}, perfil ${({economy:"Económico",balanced:"Equilibrado",advanced:"Avanzado",custom:"Personalizado"}[data.inherited.profile] ?? data.inherited.profile)})` : ""}.
            {data.inherited.quotaUsd ? ` Cuota mensual asignada: ${usd(data.inherited.quotaUsd)}.` : " Sin cuota propia: se aplica solo el presupuesto compartido."} Las claves, el presupuesto y las políticas las administra la instancia.
          </p>
        )}
        {mode === "disabled" && <p className="text-sm text-[hsl(var(--muted-foreground))]">MirAI no hará consultas a proveedores de IA para esta empresa, ni en conversaciones, menciones, reuniones, informes o análisis. Las funciones nativas de Runly siguen disponibles.</p>}
        {mode === "custom" && <p className="text-sm text-[hsl(var(--muted-foreground))]">Esta empresa usa solo sus propias claves y su propio presupuesto. Nunca recurre a las claves de la instancia ni de otras empresas, aunque las suyas fallen.</p>}
        {!p.canInherit && <p className="text-xs text-[hsl(var(--muted-foreground))]">Heredar la configuración compartida requiere la autorización del administrador de la instancia.</p>}
        {!p.allowCustom && <p className="text-xs text-[hsl(var(--muted-foreground))]">La instancia no permite configuración propia.</p>}
      </div>
    </SectionCard>
  );
}
