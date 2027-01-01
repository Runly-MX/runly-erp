import {
  LEAD_PRIORITY_OPTIONS,
  LEAD_STATUS_OPTIONS,
} from "./growth-leads.js";

// Shared by the leads list and the list pane beside an open lead.
export const LEADS_BLUEPRINT = {
  key: "growth.leads.table",
  schema: {
    apiPath: "/growth/leads",
    primaryField: "name",
    card: { subtitleFields: ["companyName", "email"] },
    statusField: "status",
    searchable: true,
    searchPlaceholder: "Buscar por nombre, correo, teléfono o empresa...",
    columns: [
      { field: "name", label: "Lead", sortable: true, link: true },
      {
        field: "status",
        label: "Estado",
        sortable: true,
        type: "select",
        options: LEAD_STATUS_OPTIONS,
        component: "runly.growth:LeadStatusBadge",
      },
      {
        field: "priority",
        label: "Prioridad",
        sortable: false,
        type: "select",
        options: LEAD_PRIORITY_OPTIONS,
        component: "runly.growth:LeadPriorityBadge",
        defaultVisible: false,
      },
      { field: "email", label: "Correo", sortable: false, defaultVisible: false },
      { field: "phone", label: "Teléfono", sortable: false, defaultVisible: false },
      { field: "companyName", label: "Empresa", sortable: false, defaultVisible: false },
      { field: "source", label: "Fuente", sortable: false, defaultVisible: false },
      { field: "assignedToName", label: "Asignado a", sortable: false, defaultVisible: false },
      { field: "createdAt", label: "Entrada", type: "date", sortable: true },
    ],
    filters: [
      { key: "status", label: "Estado", type: "select", options: LEAD_STATUS_OPTIONS },
      { key: "priority", label: "Prioridad", type: "select", options: LEAD_PRIORITY_OPTIONS },
    ],
    emptyState: {
      icon: "UserRoundSearch",
      title: "Aún no hay leads",
      message: "Las consultas de los formularios de tu sitio aparecerán aquí. También puedes capturarlas a mano.",
      actionLabel: "Nuevo lead",
    },
  },
};
