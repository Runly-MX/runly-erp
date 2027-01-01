import { toLocalIso } from '../../../lib/localDate.js';
import { useMemo } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { RunlyTable, Button, ErrorState, LoadingState, PageHeader } from "@runly/ui";
import { FileSpreadsheet, FileText, Plus } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { runly } from "../../../lib/runly";
import { buildHrEmployeesTableProps } from "../lib/hr-employees-table-props.js";
import { resolveHrScreenAccess } from "../lib/hr-screen-access.js";

import { HR_EMPLOYEES_BLUEPRINT } from "../blueprints/hr-employee-table.blueprint.js";
import HrEmployeeDetail from "./HrEmployeeDetail";
import HrEmployeeForm from "./HrEmployeeForm";
import HrOrgChartScreen from "./HrOrgChartScreen";
import HrCatalogsScreen from "./HrCatalogsScreen";

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  setTimeout(() => {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }, 100);
}

// ── Main screen ───────────────────────────────────────────────────────────────

export default function HrScreen() {
  const { session, userProfile } = useAuth();
  const token = session?.access_token;
  const { activeCompanyId } = useActiveCompany();
  const permissions = userProfile?.permissions ?? [];
  const hasPermission = (key) =>
    Boolean(userProfile?.isAdmin || permissions.includes(key));
  const screenAccess = resolveHrScreenAccess({ token, userProfile });
  const canCreateEmployees = hasPermission("hr.employee.create");
  const { "*": wildcard } = useParams();
  const navigate = useNavigate();

  const isOrgChartRoute = wildcard === "hr/org-chart";
  const isCatalogsRoute = wildcard === "hr/catalogs";
  const isNewRoute = wildcard === "hr/employees/new";

  const editMatch = wildcard?.match(/^hr\/employees\/([^/]+)\/edit$/);
  const editEmployeeId = editMatch?.[1] ?? null;

  const detailMatch = !editMatch && wildcard?.match(/^hr\/employees\/([^/]+)$/);
  const detailEmployeeId = detailMatch?.[1] ?? null;

  const bulkActions = useMemo(() => [
    {
      label: "Exportar Excel",
      icon: FileSpreadsheet,
      onClick: async (selectedRows) => {
        try {
          const ids = selectedRows.map((r) => r.id).filter(Boolean);
          const blob = await runly.hr.exportEmployeesExcel(ids, token);
          downloadBlob(blob, `colaboradores-${toLocalIso()}.xlsx`);
          toast.success("Excel generado");
        } catch {
          toast.error("No se pudo exportar el archivo Excel.");
        }
      },
    },
    {
      label: "Exportar PDF",
      icon: FileText,
      onClick: async (selectedRows) => {
        try {
          const ids = selectedRows.map((r) => r.id).filter(Boolean);
          const blob = await runly.hr.exportEmployeesPdf(ids, token);
          downloadBlob(blob, `colaboradores-${toLocalIso()}.pdf`);
          toast.success("PDF generado");
        } catch {
          toast.error("No se pudo generar el PDF.");
        }
      },
    },
  ], [token]);

  if (isOrgChartRoute) return <HrOrgChartScreen />;
  if (isCatalogsRoute) return <HrCatalogsScreen />;

  if (isNewRoute) {
    return (
      <div className="min-h-dvh">
        <HrEmployeeForm employeeId={null} />
      </div>
    );
  }

  if (editEmployeeId) {
    return (
      <div className="min-h-dvh">
        <HrEmployeeForm employeeId={editEmployeeId} />
      </div>
    );
  }

  if (detailEmployeeId) {
    return (
      <div className="min-h-dvh">
        <HrEmployeeDetail employeeId={detailEmployeeId} />
      </div>
    );
  }

  if (screenAccess === "loading") {
    return (
      <div className="p-4 md:p-6 space-y-6 min-h-dvh">
        <PageHeader
          eyebrow="Runly HR"
          title="Colaboradores"
          description="Directorio y expedientes del equipo."
        />
        <LoadingState
          title="Cargando colaboradores"
          description="Preparando permisos y datos del módulo."
        />
      </div>
    );
  }

  if (screenAccess === "forbidden") {
    return (
      <div className="p-4 md:p-6 space-y-6 min-h-dvh">
        <PageHeader
          eyebrow="Runly HR"
          title="Colaboradores"
          description="Directorio y expedientes del equipo."
        />
        <ErrorState message="No tienes permisos para ver los colaboradores." />
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 space-y-6 min-h-dvh">
      <PageHeader
        eyebrow="Runly HR"
        title="Colaboradores"
        description="Directorio y expedientes del equipo."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={() => navigate("/app/m/runly.hr/hr/org-chart")}
            >
              Organigrama
            </Button>
            {canCreateEmployees && (
              <Button onClick={() => navigate("/app/m/runly.hr/hr/employees/new")}>
                <Plus className="mr-2 h-4 w-4" />
                Nuevo colaborador
              </Button>
            )}
          </div>
        }
      />
      <RunlyTable
        rowHref={(row) => `/app/m/runly.hr/hr/employees/${row.id}`}
        {...buildHrEmployeesTableProps({
          blueprint: HR_EMPLOYEES_BLUEPRINT,
          token,
          companyId: activeCompanyId,
          onView: (row) => navigate(`/app/m/runly.hr/hr/employees/${row.id}`),
          bulkActions,
        })}
      />
    </div>
  );
}
