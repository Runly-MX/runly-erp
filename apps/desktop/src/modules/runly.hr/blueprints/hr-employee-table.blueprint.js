// Shared by the employee list and the list pane beside an open record.
const EMPLOYMENT_TYPE_OPTIONS = [
  { value: "full_time", label: "Tiempo completo" },
  { value: "part_time", label: "Medio tiempo" },
  { value: "contractor", label: "Contratista" },
  { value: "intern", label: "Practicante" },
];

const STATUS_OPTIONS = [
  { value: "active", label: "Activo", color: "#16a34a" },
  { value: "vacation", label: "Vacaciones", color: "#2563eb" },
  { value: "inactive", label: "Inactivo", color: "#64748b" },
  { value: "terminated", label: "Baja", color: "#dc2626" },
];

export const HR_EMPLOYEES_BLUEPRINT = {
  key: "hr.employees.table",
  schema: {
    apiPath: "/hr/employees",
    primaryField: "full_name",
    subtitleField: "job_title",
    folders: {
      param: "departmentId",
      apiPath: "/hr/departments?enabled=true&limit=300",
      title: "Departamentos",
      allLabel: "Todos",
      countField: "employeeCount",
      noneOption: { value: "__none__", label: "Sin departamento" },
    },
    searchable: true,
    searchPlaceholder: "Buscar colaborador...",
    columns: [
      {
        field: "photo_file_id",
        label: "Foto",
        type: "image-asset",
        sortable: false,
        // Own cover photo wins; if the row has none, falls back to the
        // linked account's avatar (user_profile_id); if there's no photo
        // at all, shows initials from full_name instead of a bare icon.
        avatarUserField: "user_profile_id",
        avatarLabelField: "full_name",
      },
      { field: "full_name", label: "Nombre", sortable: true, link: true },
      { field: "employee_code", label: "Código", sortable: false },
      { field: "job_title", label: "Puesto", sortable: false },
      { field: "department", label: "Departamento", sortable: false },
      {
        field: "status",
        label: "Estado",
        sortable: true,
        type: "select",
        options: STATUS_OPTIONS,
      },
      {
        field: "employment_type",
        label: "Tipo",
        sortable: false,
        type: "select",
        options: EMPLOYMENT_TYPE_OPTIONS,
      },
      { field: "hire_date", label: "Ingreso", sortable: true, type: "date" },
      { field: "work_email", label: "Email trabajo", sortable: false, defaultVisible: false },
      { field: "phone", label: "Teléfono", sortable: false, defaultVisible: false },
      { field: "work_location", label: "Ubicación", sortable: false, defaultVisible: false },
      { field: "manager_name", label: "Manager", sortable: false, defaultVisible: false },
      { field: "termination_date", label: "Fecha baja", sortable: false, type: "date", defaultVisible: false },
      { field: "personal_email", label: "Email personal", sortable: false, defaultVisible: false },
    ],
    filters: [
      { key: "status", label: "Estado", type: "select", options: STATUS_OPTIONS },
      { key: "employment_type", label: "Tipo de empleo", type: "select", options: EMPLOYMENT_TYPE_OPTIONS },
    ],
    emptyState: { message: "No hay colaboradores registrados." },
  },
};
