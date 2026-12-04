// An image or scanned PDF the person saved to Archivos from the Home: its text is
// recognized by the existing Content Intelligence worker (same queue, same
// permissions, same company), and the Home only reads the published result. The
// candidates are suggestions: the person picks or corrects the identifiers before
// anything is searched, and nothing is created or changed.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, ScanText } from "lucide-react";
import { Button, TextareaField, cn } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useActiveCompany } from "../../company/ActiveCompanyProvider";
import { runly } from "../../lib/runly";
import { recognizedIdentifiers } from "../../lib/universal/query/attachments";
import { HomeSerialCompare } from "./HomeSerialCompare";

const WAITING = ["pending", "processing", "unprocessed"];
const MESSAGES = {
  disabled: "El reconocimiento de texto está desactivado en esta empresa. Escribe el número de serie para buscarlo.",
  unsupported: "Este formato no admite reconocimiento de texto. Escribe el número de serie para buscarlo.",
  failed: "No se pudo reconocer el texto. Escribe el número de serie para buscarlo.",
  cancelled: "El reconocimiento se canceló. Escribe el número de serie para buscarlo.",
};

export function HomeRecognizedText({ fileId }) {
  const { session } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const [text, setText] = useState("");
  const [values, setValues] = useState(null);
  const [requesting, setRequesting] = useState(false);
  const { data, isError } = useQuery({
    queryKey: ["home-recognized", activeCompanyId, fileId],
    queryFn: ({ signal }) => runly.contentIntelligence.result(fileId, token, null, signal),
    enabled: Boolean(token && fileId),
    gcTime: 0,
    retry: (n, err) => ![401, 403, 404].includes(err?.status) && n < 2,
    refetchInterval: (q) => (WAITING.includes(q.state.data?.data?.state) ? 4000 : false),
  });
  const result = data?.data;
  const candidates = useMemo(() => recognizedIdentifiers(result?.pages), [result]);
  const lines = text.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);

  async function recognize() {
    setRequesting(true);
    try { await runly.contentIntelligence.process(fileId, {}, token); } catch (err) { toast.error(err?.message ?? "No se pudo solicitar el reconocimiento."); } finally { setRequesting(false); }
  }
  const toggle = (value) => setText((t) => {
    const list = t.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
    return (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]).join("\n");
  });

  const state = isError ? "failed" : result?.state;
  return (
    <div className="space-y-4">
      {!result && !isError ? (
        <p className="flex items-center gap-2 text-sm"><Loader2 size={15} className="animate-spin" aria-hidden /> Consultando el reconocimiento de texto...</p>
      ) : WAITING.includes(state) ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Loader2 size={15} className="animate-spin" aria-hidden />
          <span>{state === "unprocessed" ? "En espera de reconocimiento." : `Reconociendo texto${result.progress ? ` (${Math.round(result.progress)}%)` : ""}...`}</span>
          {state === "unprocessed" && (
            <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={requesting} onClick={recognize}><ScanText size={14} aria-hidden /> Reconocer ahora</Button>
          )}
        </div>
      ) : MESSAGES[state] ? (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">{MESSAGES[state]}</p>
      ) : candidates.length ? (
        <div className="space-y-2">
          <p className="text-sm">Posibles identificadores reconocidos. El reconocimiento puede equivocarse: elige o corrige los valores antes de buscar.</p>
          <div className="flex flex-wrap gap-2">
            {candidates.map((c) => (
              <button key={c} type="button" aria-pressed={lines.includes(c)} onClick={() => toggle(c)}
                className={cn("cursor-pointer rounded-full px-3 py-1 font-mono text-xs", lines.includes(c) ? "bg-(--brand-primary)/15 text-(--brand-primary)" : "fluid-glass")}>
                {c}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-sm text-[hsl(var(--muted-foreground))]">No se reconoció ningún valor con forma de número de serie. Escríbelo para buscarlo.</p>
      )}
      <TextareaField label="Números de serie a buscar (uno por línea)" rows={3} value={text} onChange={(e) => { setText(e.target.value); setValues(null); }} />
      <Button type="button" variant="outline" disabled={!lines.length} onClick={() => setValues(lines.slice(0, 500).map((value, i) => ({ row: i + 1, value })))}>Preparar búsqueda</Button>
      {values && <HomeSerialCompare values={values} sourceLabel="los identificadores elegidos" rowLabel="N.º" />}
    </div>
  );
}
