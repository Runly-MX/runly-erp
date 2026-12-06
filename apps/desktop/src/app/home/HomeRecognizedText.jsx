// An image or scanned PDF the person saved to Archivos from the Home: its text is
// recognized by the existing Content Intelligence worker (same queue, same
// permissions, same company), and the Home only reads the published result. The
// candidates are suggestions: the person picks or corrects the identifiers before
// anything is searched, and nothing is created or changed.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, ScanText } from "lucide-react";
import { Button } from "@runly/ui";
import { useAuth } from "../../auth/AuthProvider";
import { useActiveCompany } from "../../company/ActiveCompanyProvider";
import { runly } from "../../lib/runly";
import { HomeRecognizedValues } from "./HomeRecognizedValues";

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

  async function recognize() {
    setRequesting(true);
    try { await runly.contentIntelligence.process(fileId, {}, token); } catch (err) { toast.error(err?.message ?? "No se pudo solicitar el reconocimiento."); } finally { setRequesting(false); }
  }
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
      ) : <HomeRecognizedValues pages={result?.pages} />}
    </div>
  );
}
