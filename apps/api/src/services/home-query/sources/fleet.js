// Fleet as Home query sources: vehicles and service reports (maintenance,
// service, repair). Only what the Fleet model stores: no "available" state
// (the module does not define one), costs only as recorded on finalized or
// draft reports, without a currency the module does not keep.
const STATUS = { active: 'Activo', maintenance: 'En mantenimiento', inactive: 'Inactivo', retired: 'Retirado' };
const REPORT_TYPES = { maintenance: 'Mantenimiento', service: 'Servicio', repair: 'Reparación', other: 'Otro' };
const REPORT_STATUS = { draft: 'Borrador', finalized: 'Finalizado' };
const UPCOMING_DAYS = 30;
const company = (ctx) => ({ companyId: ctx.companyId });
const catalog = (model) => ({ model, where: (ctx) => ({ companyId: ctx.companyId }) });

async function namesById(prisma, model, ids, pick = (r) => r.name, select = { id: true, name: true }) {
  const list = [...new Set(ids.filter(Boolean))];
  if (!list.length) return new Map();
  const rows = await prisma[model].findMany({ where: { id: { in: list } }, select });
  return new Map(rows.map((r) => [r.id, pick(r)]));
}

export function createFleetSources({ prisma }) {
  const vehicles = {
    module: 'runly.fleet', entity: 'vehicle', tool: 'fleet_vehicles_search', permission: 'fleet.vehicles.read',
    label: 'Flota', icon: 'Truck', noun: ['vehículo', 'vehículos'], countLabel: 'Total de vehículos',
    path: '/app/m/runly.fleet/vehicles', record: '/app/m/runly.fleet/vehicles/{id}', note: 'vehículos vigentes de la empresa', priority: 2,
    ops: ['count', 'list', 'group'],
    words: ['vehiculo|auto|automovil|carro|coche|camion|camioneta|unidad|flota|moto|motocicleta|flotilla'],
    model: 'fleetVehicle',
    base: (ctx) => ({ companyId: ctx.companyId, enabled: true }),
    filters: {
      status: { label: 'Estado', field: 'status', values: STATUS },
      vehicleTypeId: { label: 'Tipo', field: 'vehicleTypeId', catalog: 'type' },
      vehicleBrandId: { label: 'Marca', field: 'vehicleBrandId', catalog: 'brand' },
      vehicleModelId: { label: 'Modelo', field: 'vehicleModelId', catalog: 'model' },
      withoutDriver: { label: 'Sin conductor asignado', flag: true, where: () => ({ driverId: null }) },
      insuranceExpiring: {
        label: `Seguro por vencer (${UPCOMING_DAYS} días)`, flag: true,
        where: async (_, ctx) => {
          const rows = await prisma.$queryRaw`SELECT DISTINCT vehicle_id AS id FROM fleet_insurance_policy
            WHERE company_id = ${ctx.companyId}::uuid AND enabled = true
              AND expiry_date::date BETWEEN CURRENT_DATE AND CURRENT_DATE + ${UPCOMING_DAYS}::int`;
          return { id: { in: rows.map((r) => r.id) } };
        },
      },
    },
    rules: [
      { w: 'activo|activa|activos|operando|operativo|operativa', f: { status: 'active' } },
      { w: 'mantenimiento|taller|reparacion', f: { status: 'maintenance' } },
      { w: 'inactivo|inactiva', f: { status: 'inactive' } },
      { w: 'retirado|retirada|baja', f: { status: 'retired' } },
      { w: 'sin conductor|chofer|operador', f: { withoutDriver: true } },
      { w: 'seguro|poliza por vencer', f: { insuranceExpiring: true } },
      { w: 'seguro|poliza vencer|venciendo', f: { insuranceExpiring: true } },
      { w: 'estado|estatus', d: 'status' },
      { w: 'tipo|categoria|clase', d: 'type' },
      { w: 'marca|fabricante', d: 'brand' },
      { w: 'modelo', d: 'model' },
      { w: 'ano|anio', d: 'year' },
      { w: 'modelo ano', d: 'year' },
      { w: 'mes|mensual|evolucion|tendencia', d: 'month' },
    ],
    filterWords: { status: { active: 'activos', maintenance: 'en mantenimiento', inactive: 'inactivos', retired: 'retirados' }, withoutDriver: { true: 'sin conductor' }, insuranceExpiring: { true: 'con seguro por vencer' } },
    dimensions: {
      status: { label: 'Estado', field: 'status', labels: STATUS, empty: 'Sin estado', filter: 'status' },
      type: { label: 'Tipo', field: 'vehicleTypeId', catalog: catalog('fleetVehicleType'), empty: 'Sin tipo', filter: 'vehicleTypeId' },
      brand: { label: 'Marca', field: 'vehicleBrandId', catalog: catalog('fleetVehicleBrand'), empty: 'Sin marca', filter: 'vehicleBrandId' },
      model: { label: 'Modelo', field: 'vehicleModelId', catalog: catalog('fleetVehicleModel'), empty: 'Sin modelo', filter: 'vehicleModelId' },
      year: { label: 'Año', field: 'year', empty: 'Sin año' },
      month: { label: 'Mes de alta', series: true },
    },
    quick: ['status', 'type', 'brand'],
    period: { field: 'createdAt', label: 'Alta' },
    periodLabel: 'registrados',
    list: {
      select: { id: true, plate: true, status: true, year: true, vehicleBrandId: true, vehicleModelId: true, vehicleTypeId: true, driverId: true, economicGroupNumber: true, economicIndividualNumber: true, brand: true, modelName: true },
      orderBy: [{ plate: 'asc' }, { id: 'asc' }],
      async prepare(rows) {
        const [brands, models, types, drivers] = await Promise.all([
          namesById(prisma, 'fleetVehicleBrand', rows.map((r) => r.vehicleBrandId)),
          namesById(prisma, 'fleetVehicleModel', rows.map((r) => r.vehicleModelId)),
          namesById(prisma, 'fleetVehicleType', rows.map((r) => r.vehicleTypeId)),
          namesById(prisma, 'fleetDriver', rows.map((r) => r.driverId), (d) => [d.firstName, d.lastName].filter(Boolean).join(' '), { id: true, firstName: true, lastName: true }),
        ]);
        return rows.map((r) => ({ ...r, brandName: brands.get(r.vehicleBrandId) ?? r.brand, modelLabel: models.get(r.vehicleModelId) ?? r.modelName, typeName: types.get(r.vehicleTypeId), driverName: drivers.get(r.driverId) }));
      },
      columns: [
        { key: 'plate', label: 'Placa', link: true, mono: true, value: (r) => r.plate },
        { key: 'economic', label: 'Número económico', mono: true, value: (r) => [r.economicGroupNumber, r.economicIndividualNumber].filter(Boolean).join('-') || null },
        { key: 'brand', label: 'Marca', value: (r) => r.brandName },
        { key: 'model', label: 'Modelo', value: (r) => r.modelLabel },
        { key: 'year', label: 'Año', value: (r) => r.year },
        { key: 'type', label: 'Tipo', value: (r) => r.typeName },
        { key: 'driver', label: 'Conductor', value: (r) => r.driverName },
        { key: 'status', label: 'Estado', value: (r) => STATUS[r.status] ?? r.status },
      ],
    },
  };

  const services = {
    module: 'runly.fleet', entity: 'service', tool: 'fleet_vehicles_search', permission: 'fleet.reports.read',
    label: 'Flota', icon: 'Wrench', noun: ['servicio', 'servicios'], countLabel: 'Total de servicios',
    path: '/app/m/runly.fleet/reports', record: '/app/m/runly.fleet/reports/{id}', note: 'reportes de mantenimiento, servicio y reparación', priority: 3,
    ops: ['count', 'list', 'group'],
    words: ['servicio|mantenimiento|reparacion|bitacora', 'reporte de flota|servicio|mantenimiento'],
    model: 'fleetReport',
    base: (ctx) => ({ companyId: ctx.companyId, enabled: true }),
    filters: {
      reportType: { label: 'Tipo', field: 'reportType', values: REPORT_TYPES },
      status: { label: 'Estado', field: 'status', values: REPORT_STATUS },
      vehicleId: { label: 'Vehículo', field: 'vehicleId', catalog: 'vehicle' },
      upcoming: {
        label: `Próximo servicio en ${UPCOMING_DAYS} días`, flag: true,
        where: () => ({ nextServiceDate: { gte: new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`), lte: new Date(Date.now() + UPCOMING_DAYS * 86_400_000) } }), // eslint-disable-line no-restricted-syntax -- @db.Date compared as UTC date
      },
    },
    rules: [
      { w: 'proximo|proxima|siguiente|pendiente|programado|programada', f: { upcoming: true } },
      { w: 'borrador', f: { status: 'draft' } },
      { w: 'finalizado|finalizada|cerrado|cerrada|terminado|terminada', f: { status: 'finalized' } },
      { w: 'tipo|clase', d: 'type' },
      { w: 'vehiculo|unidad|placa|auto|camion', d: 'vehicle' },
      { w: 'estado|estatus', d: 'status' },
      { w: 'mes|mensual|evolucion|tendencia', d: 'month' },
      { w: 'gasto|gastos|costo|costos|importe', measure: 'cost' },
    ],
    filterWords: { upcoming: { true: 'próximos' }, status: { draft: 'en borrador', finalized: 'finalizados' }, reportType: REPORT_TYPES },
    dimensions: {
      type: { label: 'Tipo', field: 'reportType', labels: REPORT_TYPES, empty: 'Sin tipo', filter: 'reportType' },
      status: { label: 'Estado', field: 'status', labels: REPORT_STATUS, empty: 'Sin estado', filter: 'status' },
      vehicle: { label: 'Vehículo', field: 'vehicleId', catalog: { model: 'fleetVehicle', label: 'plate', where: company }, empty: 'Sin vehículo', filter: 'vehicleId' },
      month: { label: 'Mes', series: true },
    },
    measures: { cost: { field: 'totalCost', label: 'Costo registrado' } },
    quick: ['type', 'vehicle', 'status'],
    period: { field: 'reportDate', label: 'Fecha', date: true },
    periodLabel: 'con fecha',
    list: {
      select: { id: true, folio: true, reportType: true, status: true, reportDate: true, vehicleId: true, nextServiceDate: true, totalCost: true, title: true },
      orderBy: [{ reportDate: 'desc' }, { id: 'desc' }],
      async prepare(rows) {
        const plates = await namesById(prisma, 'fleetVehicle', rows.map((r) => r.vehicleId), (v) => v.plate, { id: true, plate: true });
        return rows.map((r) => ({ ...r, plate: plates.get(r.vehicleId) }));
      },
      columns: [
        { key: 'folio', label: 'Folio', link: true, mono: true, value: (r) => r.folio ?? r.title ?? 'Sin folio' },
        { key: 'type', label: 'Tipo', value: (r) => REPORT_TYPES[r.reportType] ?? r.reportType },
        { key: 'vehicle', label: 'Vehículo', mono: true, value: (r) => r.plate },
        { key: 'date', label: 'Fecha', value: (r) => r.reportDate?.toISOString().slice(0, 10) }, // eslint-disable-line no-restricted-syntax -- @db.Date
        { key: 'next', label: 'Próximo servicio', value: (r) => r.nextServiceDate?.toISOString().slice(0, 10) }, // eslint-disable-line no-restricted-syntax -- @db.Date
        { key: 'cost', label: 'Costo registrado', number: true, value: (r) => (r.totalCost == null ? null : Number(r.totalCost)) },
        { key: 'status', label: 'Estado', value: (r) => REPORT_STATUS[r.status] ?? r.status },
      ],
    },
  };
  return [vehicles, services];
}
