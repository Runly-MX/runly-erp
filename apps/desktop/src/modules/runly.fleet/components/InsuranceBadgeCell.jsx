// Registry key: runly.fleet:InsuranceBadgeCell
// Props (insurance list): { value: 'active' | 'expired' | 'disabled' } — from `status` column
// Props (vehicle list):   { insurance_status: 'active' | 'expired' | 'none' }
import { Badge } from "@runly/ui";

const STATUS_CONFIG = {
  active: { label: "Con póliza", variant: "success" },
  expired: { label: "Vencida", variant: "warning" },
  none: { label: "Sin póliza", variant: "secondary" },
  disabled: { label: "Desactivada", variant: "secondary" },
};

export default function InsuranceBadgeCell({ value, insurance_status }) {
  const key = value ?? insurance_status;
  const cfg = STATUS_CONFIG[key] ?? { label: key ?? "—", variant: "secondary" };
  return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
}
