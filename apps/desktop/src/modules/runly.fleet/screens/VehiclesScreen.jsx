import { useMemo } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { RunlyCrudView, Button, PageHeader } from "@runly/ui";
import { Plus } from "lucide-react";
import { useAuth } from "../../../auth/AuthProvider";
import { useActiveCompany } from "../../../company/ActiveCompanyProvider";
import { componentRegistry } from "../../../lib/moduleComponentRegistry";
import { getApiUrl } from "../../../lib/runtimeConfig.js";
import { runly } from "../../../lib/runly";
import { useMiraiRecordContext } from "../../runly.chat/lib/miraiPageContext";
import { FLEET_VEHICLE_MODEL_FORM_BLUEPRINT, FLEET_CATALOG_INLINE_BLUEPRINTS } from "./CatalogsScreen.jsx";
import { DRIVER_QUICK_FORM_BLUEPRINT } from "./DriversScreen.jsx";
import { useFleetLive } from "../hooks/useFleetLive.js";
import { useLogPermissions } from "../hooks/useFleetLog.js";
import { useCrudRoute } from '../../../hooks/useCrudRoute.js'
import { useRecordViewDesign } from '../../../hooks/useRecordViewDesign.jsx'
import { RecordTasks } from '../../../components/RecordTasks.jsx'

const API_BASE = getApiUrl();
const BASE_PATH = "/app/m/runly.fleet/vehicles";

const VEHICLE_STATUS_OPTIONS = [
  { value: "active", label: "Activo", color: "#059669" },
  { value: "maintenance", label: "En mantenimiento", color: "#b45309" },
  { value: "inactive", label: "Inactivo", color: "#64748b" },
  { value: "retired", label: "Retirado", color: "#dc2626" },
];

// Shared by list and record; the list ignores detail and action.
const VEHICLE_ALERTS = [
  {
    field: "insurance_status", equals: "expired", label: "Póliza vencida", tone: "bad",
    detail: "La unidad circula sin cobertura.",
    action: { label: "Ver pólizas", hrefTemplate: "/app/m/runly.fleet/insurance" },
  },
  {
    field: "insurance_status", equals: "none", label: "Sin póliza", tone: "warn",
    action: { label: "Agregar póliza", hrefTemplate: "/app/m/runly.fleet/insurance/new" },
  },
  { field: "driver_id", covers: ["driver_name"], blank: true, label: "Sin conductor", tone: "info", action: { label: "Asignar", edit: true } },
];

// First match wins: "camioneta" has to come before "camion".
const VEHICLE_ICON = {
  field: "vehicle_type_name",
  map: [
    ["camioneta", "CarFront"],
    ["camión", "Truck"], ["camion", "Truck"], ["carga", "Truck"],
    ["tráiler", "Truck"], ["trailer", "Truck"],
    ["autobús", "Bus"], ["autobus", "Bus"],
    ["van", "Van"],
    ["moto", "Motorbike"],
  ],
  fallback: "Car",
};

const VEHICLE_TABLE = {
  key: "fleet.vehicle.table",
  kind: "TABLE",
  schema: {
    entity: "vehicle",
    component: "RunlyTable",
    apiPath: "/fleet/vehicles",
    primaryField: "plate",
    defaultViewMode: "grid",
    statusField: "status",
    searchable: true,
    searchPlaceholder: "Buscar vehículo...",
    urlFilters: true,
    filters: [
      { field: "status", label: "Estado", type: "select", options: VEHICLE_STATUS_OPTIONS },
      {
        field: "insurance_status", label: "Seguro", type: "select",
        options: [
          { value: "active", label: "Vigente" },
          { value: "expired", label: "Vencida" },
          { value: "none", label: "Sin póliza" },
        ],
      },
      { field: "driver", label: "Conductor", type: "select", options: [{ value: "none", label: "Sin conductor" }] },
    ],
    counters: { field: "status" },
    export: { apiPath: "/fleet/vehicles/export", formats: ["xlsx"] },
    alerts: VEHICLE_ALERTS,
    card: {
      icon: VEHICLE_ICON,
      subtitleFields: ["vehicle_brand_name", "vehicle_model_name", "vehicle_model_year"],
      facts: ["vehicle_type_name", "full_economic_number"],
      footer: { start: "driver_name" },
    },
    columns: [
      {
        field: "cover_image_file_asset_id",
        label: "Imagen",
        sortable: false,
        type: "image-asset",
        imagesApiPath: "/fleet/vehicles/:id/documents",
      },
      {
        field: "plate",
        label: "Matrícula",
        sortable: true,
        link: true,
        subtitleFields: ["vehicle_brand_name", "vehicle_model_name", "vehicle_model_year"],
      },
      { field: "vehicle_brand_name", label: "Marca", sortable: false, defaultVisible: false },
      { field: "vehicle_model_name", label: "Modelo", sortable: false, defaultVisible: false },
      {
        field: "vehicle_model_year",
        label: "Año",
        sortable: false,
        type: "number",
        defaultVisible: false,
      },
      { field: "color", label: "Color", sortable: false, type: "color", defaultVisible: false },
      {
        field: "status",
        label: "Estado",
        sortable: true,
        type: "select",
        options: VEHICLE_STATUS_OPTIONS,
      },
      { field: "alerts", label: "Por resolver", type: "alerts", sortable: false },
      {
        field: "is_financed",
        label: "Financiado",
        sortable: true,
        type: "boolean",
        defaultVisible: false,
      },
      {
        field: "full_economic_number",
        label: "No. Económico",
        sortable: false,
        defaultVisible: false,
      },
      { field: "vehicle_type_name", label: "Tipo", sortable: false, defaultVisible: false },
      {
        field: "driver_name",
        label: "Conductor",
        sortable: false,
        hrefTemplate: "/app/m/runly.fleet/drivers/:driver_id",
      },
      {
        field: "insurance_status",
        label: "Seguro",
        sortable: false,
        component: "runly.fleet:InsuranceBadgeCell",
        defaultVisible: false,
      },
    ],
    actions: [
      {
        label: "Crear vehículo",
        permission: "fleet.vehicles.create",
        variant: "primary",
      },
    ],
    rowActions: [
      { label: "Ver detalle", permission: "fleet.vehicles.read" },
      { label: "Editar", permission: "fleet.vehicles.update" },
      { label: "Desactivar", permission: "fleet.vehicles.delete" },
    ],
    emptyState: {
      icon: "Truck",
      title: "Aún no hay vehículos",
      message: "Registra tu primera unidad para dar seguimiento a su chofer, seguro y mantenimiento.",
      actionLabel: "Crear vehículo",
    },
  },
};

const VEHICLE_FORM = {
  key: "fleet.vehicle.form",
  kind: "FORM",
  schema: {
    entity: "vehicle",
    component: "RunlyForm",
    apiPath: "/fleet/vehicles",
    sections: [
      {
        id: "identification",
        label: "Identificación del vehículo",
        icon: "Truck",
        collapsible: true,
        fields: [
          {
            field: "plate",
            label: "Matrícula",
            type: "text",
            required: true,
            hint: "Placa oficial de circulación (ej. ABC-1234)",
          },
          {
            field: "vehicle_model_id",
            label: "Modelo de vehículo",
            type: "relation",
            required: true,
            hint: "Selecciona la marca, modelo y año del vehículo",
            relation: {
              apiPath: "/fleet/catalogs/vehicle-models",
              labelField: ["brand_name", "name", "year"],
              labelSeparator: " · ",
              pageSize: 50,
              preload: false,
              clearable: true,
              disabledField: "enabled",
              dependsOn: ["vehicle_brand_id", "vehicle_type_id"],
              queryParams: {
                brand_id: "vehicle_brand_id",
                type_id: "vehicle_type_id",
              },
              create: {
                enabled: true,
                label: "Crear modelo de vehículo",
                mode: "modal",
                prefillFromSearch: true,
                title: "Crear modelo de vehículo",
                apiPath: "/fleet/catalogs/vehicle-models",
                viewKey: FLEET_VEHICLE_MODEL_FORM_BLUEPRINT.key,
                selectCreated: true,
                refreshOptions: true,
                permissionKey: "fleet.catalogs.create",
              },
            },
          },
          {
            field: "color",
            label: "Color del vehículo",
            type: "color",
            hint: "Color exterior principal del vehículo",
          },
          {
            field: "tank_capacity_liters",
            label: "Capacidad del tanque (L)",
            type: "decimal",
            hint: "Para avisar si se cargan más litros de los que caben.",
          },
          {
            field: "status",
            label: "Estado operativo",
            type: "select",
            required: true,
            hint: "Estado actual del vehículo dentro de la flota",
            options: VEHICLE_STATUS_OPTIONS,
          },
          {
            field: "economic_individual_number",
            label: "No. Económico individual",
            type: "text",
            hint: "Número de unidad asignado internamente (ej. 042)",
          },
        ],
      },
      {
        id: "driver",
        label: "Asignación de conductor",
        icon: "UserCheck",
        collapsible: true,
        fields: [
          {
            field: "driver_id",
            label: "Conductor asignado",
            type: "relation",
            hint: "Conductor principal responsable de esta unidad",
            relation: {
              apiPath: "/fleet/drivers",
              labelField: "driver_name",
              preload: false,
              clearable: true,
              disabledField: "enabled",
              create: {
                enabled: true,
                label: "Crear chofer",
                mode: "modal",
                prefillFromSearch: true,
                prefillSplit: ["first_name", "last_name"],
                title: "Nuevo chofer",
                apiPath: "/fleet/drivers",
                viewKey: DRIVER_QUICK_FORM_BLUEPRINT.key,
                selectCreated: true,
                refreshOptions: true,
                permissionKey: "fleet.drivers.create",
              },
            },
          },
        ],
      },
      {
        id: "financing",
        label: "Financiamiento",
        icon: "Landmark",
        collapsible: true,
        fields: [
          {
            field: "is_financed",
            label: "Vehículo financiado",
            type: "boolean",
            fullWidth: true,
            hint: "Activa esta opción si la unidad se adquirió mediante financiamiento",
          },
          {
            field: "financing_institution",
            label: "Financiera",
            type: "text",
            hint: "Nombre de la institución financiera (opcional)",
            visibleWhen: { field: "is_financed", truthy: true },
          },
          {
            field: "financing_contract_number",
            label: "No. de contrato",
            type: "text",
            visibleWhen: { field: "is_financed", truthy: true },
          },
          {
            field: "financing_start_date",
            label: "Fecha de inicio",
            type: "date",
            visibleWhen: { field: "is_financed", truthy: true },
          },
          {
            field: "financing_end_date",
            label: "Fecha de término",
            type: "date",
            visibleWhen: { field: "is_financed", truthy: true },
          },
          {
            field: "financing_monthly_payment",
            label: "Mensualidad",
            type: "currency",
            visibleWhen: { field: "is_financed", truthy: true },
          },
          {
            field: "financing_notes",
            label: "Notas de financiamiento",
            type: "markdown",
            visibleWhen: { field: "is_financed", truthy: true },
          },
        ],
      },
      {
        id: "notes",
        label: "Notas",
        icon: "FileText",
        collapsible: true,
        fields: [
          {
            field: "notes",
            label: "Observaciones adicionales",
            type: "markdown",
            hint: "Información relevante sobre el vehículo: condiciones especiales, historial, etc.",
          },
        ],
      },
      {
        id: "attachments",
        type: "attachments",
        label: "Documentos del vehículo",
        placement: "aside",
        mobileAfter: "identification",
        collapsible: true,
        attachments: {
          createMode: "stage-until-parent-create",
          editMode: "upload-immediately",
          listPath: "/fleet/vehicles/:id/documents",
          addPath: "/fleet/vehicles/:id/documents",
          removePath: "/fleet/vehicles/:id/documents/:docId",
          coverPath: "/fleet/vehicles/:id/documents/:docId/cover",
          reorderPath: "/fleet/vehicles/:id/documents/reorder",
          upload: {
            endpoint: "/files/upload",
            moduleKey: "runly.fleet",
            entityType: "FleetVehicle",
          },
          signedUrl: { endpointTemplate: "/files/:fileId/signed-url" },
          fields: {
            id: "id",
            fileAssetId: "file_asset_id",
            documentType: "document_type",
            label: "label",
            createdAt: "created_at",
            enabled: "enabled",
            fileAsset: "file_asset",
            fileName: "originalName",
            mimeType: "mimeType",
            sizeBytes: "sizeBytes",
          },
          permissions: {
            read: "fleet.vehicles.read",
            create: "fleet.vehicles.update",
            remove: "fleet.vehicles.update",
            fileUpload: "files.assets.create",
            fileRead: "files.assets.read",
          },
          limits: { maxFiles: 20, maxSizeMB: 10, allowMultiple: true },
        },
      },
    ],
    submitLabel: "Guardar vehículo",
    cancelLabel: "Cancelar",
  },
};

const VEHICLE_DETAIL = {
  key: "fleet.vehicle.detail",
  kind: "DETAIL",
  schema: {
    entity: "vehicle",
    component: "RunlyDetail",
    apiPath: "/fleet/vehicles",
    layout: "two-column",
    hero: {
      titleField: "plate",
      subtitleFields: [
        "vehicle_brand_name",
        "vehicle_model_name",
        "vehicle_model_year",
      ],
      statusField: "status",
      statusOptions: VEHICLE_STATUS_OPTIONS,
      imageField: "cover_image_file_asset_id",
      imageDocsPath: "/fleet/vehicles/:id/documents",
      fallbackIcon: VEHICLE_ICON,
      metaChips: [
        { field: "full_economic_number", label: "No. Económico", icon: "Hash" },
        { field: "vehicle_type_name", label: "Tipo", icon: "Layers" },
        { field: "color", label: "Color", type: "color" },
      ],
    },
    alerts: VEHICLE_ALERTS,
    kpis: [
      {
        label: "Operador",
        field: "driver_name",
        icon: "UserCheck",
        emptyLabel: "Sin asignar",
        hrefTemplate: "/app/m/runly.fleet/drivers/:driver_id",
      },
      {
        label: "Póliza",
        field: "insurance_status",
        type: "select",
        options: [
          { value: "active", label: "Vigente", color: "#059669" },
          { value: "expired", label: "Vencida", color: "#dc2626" },
          { value: "none", label: "Sin póliza", color: "#b45309" },
        ],
        icon: "ShieldCheck",
      },
      { label: "Póliza vence", field: "last_insurance_expiry_date", type: "date", icon: "CalendarDays" },
    ],
    sections: [
      {
        label: "Identificación del vehículo",
        column: "main",
        columns: 2,
        fields: [
          { field: "vehicle_brand_name", label: "Marca", icon: "Tag" },
          { field: "vehicle_model_name", label: "Modelo", icon: "Truck" },
          { field: "vehicle_model_year", label: "Año", icon: "CalendarDays" },
          { field: "tank_capacity_liters", label: "Capacidad del tanque (L)", type: "number", icon: "Fuel" },
        ],
      },
      {
        label: "Financiamiento",
        column: "main",
        columns: 2,
        fields: [
          {
            field: "is_financed",
            label: "Vehículo financiado",
            type: "boolean",
            icon: "Landmark",
          },
          {
            field: "financing_institution",
            label: "Financiera",
            icon: "Building2",
            visibleWhen: { field: "is_financed", truthy: true },
          },
          {
            field: "financing_contract_number",
            label: "No. contrato",
            icon: "Hash",
            visibleWhen: { field: "is_financed", truthy: true },
          },
          {
            field: "financing_start_date",
            label: "Inicio",
            type: "date",
            icon: "CalendarDays",
            visibleWhen: { field: "is_financed", truthy: true },
          },
          {
            field: "financing_end_date",
            label: "Término",
            type: "date",
            icon: "CalendarDays",
            visibleWhen: { field: "is_financed", truthy: true },
          },
          {
            field: "financing_monthly_payment",
            label: "Mensualidad",
            type: "currency",
            icon: "Tag",
            visibleWhen: { field: "is_financed", truthy: true },
          },
          {
            field: "financing_notes",
            label: "Notas",
            type: "markdown",
            icon: "FileText",
            visibleWhen: { field: "is_financed", truthy: true },
          },
        ],
      },
      {
        id: "assigned_driver",
        type: "relation-card",
        label: "Conductor asignado",
        column: "aside",
        visibleWhen: { field: "driver_id", truthy: true },
        relationCard: {
          idField: "driver_id",
          titleField: "driver_name",
          subtitleFields: ["driver_license_number", "driver_phone"],
          fallbackTitle: "Sin conductor asignado",
          hrefTemplate: "/app/m/runly.fleet/drivers/:id",
          icon: "UserCheck",
          avatarField: "driver_photo_asset_id",
          contactActions: [
            { type: "call", field: "driver_phone", label: "Llamar" },
          ],
        },
      },
      {
        id: "active_insurance",
        type: "relation-card",
        label: "Póliza de seguro activa",
        column: "aside",
        visibleWhen: { field: "active_insurance_policy", truthy: true },
        relationCard: {
          idField: "active_insurance_policy.id",
          titleField: "active_insurance_policy.insurer_name",
          subtitleFields: [
            "active_insurance_policy.policy_number",
            "active_insurance_policy.coverage_type_label",
            "active_insurance_policy.expiry_date",
          ],
          subtitleTypes: ["text", "text", "date"],
          fallbackTitle: "Sin póliza de seguro activa",
          hrefTemplate: "/app/m/runly.fleet/insurance/:id",
          icon: "ShieldCheck",
        },
      },
      {
        id: "insurance_history",
        type: "relation-list",
        label: "Historial de pólizas",
        column: "aside",
        tab: "related",
        relationList: {
          apiPath: "/fleet/vehicles/:id/insurance",
          idField: "id",
          titleField: "insurer_name",
          subtitleFields: [
            "policy_number",
            "coverage_type_label",
            "expiry_date",
          ],
          subtitleLabels: ["No.", "Cobertura:", "Vence:"],
          subtitleTypes: ["text", "text", "date"],
          hrefTemplate: "/app/m/runly.fleet/insurance/:id",
          emptyMessage: "Este vehículo no tiene pólizas registradas.",
        },
      },
      {
        label: "Observaciones",
        column: "main",
        fields: [
          {
            field: "notes",
            label: "Notas",
            type: "markdown",
            icon: "FileText",
          },
        ],
      },
      {
        id: "documents",
        type: "documents",
        label: "Documentos del vehículo",
        column: "aside",
        documents: {
          listPath: "/fleet/vehicles/:id/documents",
          addPath: "/fleet/vehicles/:id/documents",
          removePath: "/fleet/vehicles/:id/documents/:docId",
          coverPath: "/fleet/vehicles/:id/documents/:docId/cover",
          reorderPath: "/fleet/vehicles/:id/documents/reorder",
          upload: {
            endpoint: "/files/upload",
            moduleKey: "runly.fleet",
            entityType: "FleetVehicle",
          },
          fields: {
            associationId: "id",
            fileAssetId: "file_asset_id",
            documentType: "document_type",
            label: "label",
            createdAt: "created_at",
            enabled: "enabled",
            fileAsset: "file_asset",
            fileName: "originalName",
            mimeType: "mimeType",
            sizeBytes: "sizeBytes",
          },
          signedUrl: { endpointTemplate: "/files/:fileId/signed-url" },
          permissions: {
            read: "fleet.vehicles.read",
            create: "fleet.vehicles.update",
            remove: "fleet.vehicles.update",
            fileUpload: "files.assets.create",
            fileRead: "files.assets.read",
          },
        },
      },
      {
        id: "logbook",
        type: "component",
        label: "Bitácora",
        icon: "Route",
        column: "full",
        tab: "logbook",
        bare: true,
        component: "runly.fleet:VehicleLogSection",
      },
      {
        id: "history",
        type: "component",
        label: "Actividad",
        icon: "History",
        column: "aside",
        tab: "activity",
        component: "runly.fleet:HistorySection",
      },
    ],
    headerActions: [
      {
        key: "download_pdf",
        label: "Exportar PDF",
        method: "GET",
        pathTemplate: "/fleet/vehicles/:id/pdf",
        download: true,
        downloadFileName: "vehiculo.pdf",
        refreshAfter: false,
        variant: "outline",
      },
    ],
    actions: [
      { label: "Editar", permission: "fleet.vehicles.update" },
      { label: "Desactivar", permission: "fleet.vehicles.delete" },
    ],
  },
};

const VEHICLE_DETAIL_WITHOUT_LOG = {
  ...VEHICLE_DETAIL,
  schema: { ...VEHICLE_DETAIL.schema, sections: VEHICLE_DETAIL.schema.sections.filter((s) => s.id !== "logbook") },
};

function parseModeAndId(wildcard) {
  const segs = String(wildcard ?? "")
    .replace(/^\/+/, "")
    .replace(/^vehicles\/?/, "")
    .split("/")
    .filter(Boolean);
  if (segs[0] === "new") return { initialMode: "create", recordId: null };
  if (segs[1] === "edit") return { initialMode: "edit", recordId: segs[0] };
  if (segs[0]) return { initialMode: "detail", recordId: segs[0] };
  return { initialMode: "list", recordId: null };
}

export default function VehiclesScreen() {
  const { "*": wildcard } = useParams();
  const navigate = useNavigate();
  const { session, userProfile } = useAuth();
  const token = session?.access_token ?? null;
  const { activeCompanyId } = useActiveCompany();
  const liveSignal = useFleetLive();
  const canCreate = Boolean(userProfile?.isAdmin || userProfile?.permissions?.includes("fleet.vehicles.create"));

  const { initialMode, recordId } = useMemo(
    () => parseModeAndId(wildcard),
    [wildcard],
  );

  // Lightweight fetch just for the MirAI page-context label (plate); the
  // detail blueprint below does its own, separate fetch for the full record.
  const miraiVehicleQuery = useQuery({
    queryKey: ["fleet-vehicle-mirai-context", recordId],
    queryFn: () => runly.fleet.getVehicle(recordId, token),
    enabled: Boolean(token && initialMode === "detail" && recordId),
  });
  useMiraiRecordContext({
    recordType: "vehicle",
    recordId: initialMode === "detail" ? recordId : undefined,
    label: miraiVehicleQuery.data?.data?.plate,
  });

  const { handleNavigate, recordHref } = useCrudRoute(BASE_PATH);
  const { read: canReadLog } = useLogPermissions();
  const design = useRecordViewDesign(initialMode === 'detail' ? VEHICLE_DETAIL.key : null, canReadLog ? VEHICLE_DETAIL : VEHICLE_DETAIL_WITHOUT_LOG);

  return (
    <div className="p-4 md:p-6 space-y-6 min-h-dvh">
      {initialMode === "list" && (
        <PageHeader
          eyebrow="Runly Fleet"
          title="Vehículos"
          description="Registro y control de unidades de la flota."
          actions={
            canCreate && (
              <Button onClick={() => navigate(`${BASE_PATH}/new`)}>
                <Plus className="mr-2 h-4 w-4" />
                Nuevo vehículo
              </Button>
            )
          }
        />
      )}
      <RunlyCrudView
        tableBlueprint={VEHICLE_TABLE}
        formBlueprint={VEHICLE_FORM}
        detailBlueprint={design.blueprint}
        extraDetailActions={design.action ? [design.action] : []}
        token={token}
        companyId={activeCompanyId}
        apiBaseUrl={API_BASE}
        initialMode={initialMode}
        recordId={recordId}
        onNavigate={handleNavigate}
        recordHref={recordHref}
        refreshSignal={liveSignal}
        componentRegistry={componentRegistry}
        blueprints={[FLEET_VEHICLE_MODEL_FORM_BLUEPRINT, DRIVER_QUICK_FORM_BLUEPRINT, ...FLEET_CATALOG_INLINE_BLUEPRINTS]}
        suppressToolbarCreate
        showEmptyCreate={canCreate}
        detailExtras={(record) => ({ related: <RecordTasks type="vehicle" id={record.id} /> })}
      />
      {design.dialog}
    </div>
  );
}
