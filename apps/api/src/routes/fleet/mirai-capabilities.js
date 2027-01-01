// apps/api/src/routes/fleet/mirai-capabilities.js
//
// runly.fleet capability for MirAI (spec 2026-09-30-mirai-ledger-hr-fleet
// §5). Builds its own fleet/driver/insurance services the same way
// routes/fleet/vehicles-routes.js does, independent of the HTTP router.
import { createFleetService } from "./fleet-service.js";
import { createDriverService } from "./driver-service.js";
import { createInsuranceService } from "./insurance-service.js";
import { createPublicLookup } from "../../services/ai/public-lookup.js";
import { createFleetMiraiQueries } from "./fleet-mirai-queries.js";
import { createFleetMiraiActions } from "./mirai-actions.js";
import { createFleetLogService } from "./log-service.js";
import { createFleetLedgerBridge } from "./log-ledger-bridge.js";

const VEHICLE_STATUS_LABEL = { active: "activo", maintenance: "en mantenimiento", inactive: "inactivo", retired: "retirado" };

export function createFleetMiraiCapabilities({ prisma, publicLookup = createPublicLookup({ env: process.env }) }) {
  const fleetService = createFleetService({ prisma });
  const driverService = createDriverService({ prisma });
  const insuranceService = createInsuranceService({ prisma });
  const logService = createFleetLogService({ prisma, ledger: createFleetLedgerBridge({ prisma }) });

  return {
    moduleKey: "runly.fleet",
    label: "Flota",
    summary: "Vehiculos y choferes: busqueda, detalle, seguros por vencer y especificaciones publicas del fabricante; crear, editar y dar de baja vehiculos y polizas. Bitacora: quien trae cada vehiculo, odometro, combustible y consumo; anotar cargas, salidas, llegadas y lecturas.",
    tools: createFleetMiraiQueries({ prisma, fleetService, driverService, publicLookup, logService }),
    actions: createFleetMiraiActions({ fleetService, driverService, insuranceService, logService }),
    publicLookup: [{ model: "vehicle", publicFields: ["brand", "model", "year"] }],
    async describeContext(pageContext, actx) {
      if (pageContext?.recordType !== "vehicle" || !pageContext.recordId) return null;
      const row = await fleetService.getVehicle({ companyId: actx.companyId, id: String(pageContext.recordId) }).catch(() => null);
      if (!row) return null;
      const bits = [
        row.vehicle_brand_name ? `marca ${row.vehicle_brand_name}` : null,
        row.vehicle_model_name ? `modelo ${row.vehicle_model_name}` : null,
        `estado ${VEHICLE_STATUS_LABEL[row.status] ?? row.status}`,
        row.driver_name ? `conductor ${row.driver_name}` : null,
      ];
      // Logbook data has its own permission, and it never blocks the context line.
      if (actx.can?.("fleet.log.read")) {
        const options = await logService.getOptions({ companyId: actx.companyId }).catch(() => null);
        const log = options?.vehicles.find((v) => v.id === row.id);
        if (log?.odometer_km != null) bits.push(`odometro ${log.odometer_km} km`);
        if (log?.open_trip) bits.push(`lo trae ahora ${log.open_trip.driver_name}`);
      }
      return `El usuario esta viendo el vehiculo "${row.plate}" (vehicleId ${row.id}), ${bits.filter(Boolean).join(", ")}.`;
    },
  };
}
