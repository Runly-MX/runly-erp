import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { buildLogExcelBuffer, buildLogPdfBuffer } from "../log-export.js";

const report = {
  filters: { from: "2026-12-01", to: "2026-12-31", driver_id: "a" },
  branding: { companyName: "Empresa de prueba", primaryColor: "#0F766E", taxId: "-", addressLines: [] },
  summary: {
    totals: { km: 500, liters: 50, cost: 1200, kmPerLiter: 10, costPerKm: 2.4, untrackedKm: 200 },
    vehicles: [{ plate: "ABC-123", fromKm: 46000, toKm: 46500, fromOdometer: 1000, toOdometer: 1500, km: 500, untrackedKm: 200, trips: 1, fuelLoads: 1, liters: 50, cost: 1200, kmPerLiter: 10.126, costPerKm: 2.4 }],
    drivers: [
      { driverId: "a", name: "Ana López", trips: 1, km: 300, minutes: 90, liters: 50, cost: 1200 },
      { driverId: "b", name: "Otro Chofer", trips: 0, km: 0, minutes: 0, liters: 0, cost: 0 },
    ],
  },
  entries: [{
    id: "r", kind: "replacement", plate: "ABC-123", occurred_at: new Date("2026-12-11T15:00:00Z"), odometer_km: 45000, new_odometer_km: 10,
  }, ...Array.from({ length: 59 }, (_, i) => ({
    id: String(i), kind: i % 2 ? "fuel" : "trip", plate: "ABC-123", driver_name: "Ana López", occurred_at: new Date("2026-12-10T15:00:00Z"),
    odometer_km: 1100, ended_at: i % 2 ? null : new Date("2026-12-10T17:00:00Z"), end_odometer_km: i % 2 ? null : 1400,
    liters: i % 2 ? 50 : null, total_cost: i % 2 ? 1200 : null, full_tank: true, destination: null, station: null, notes: null, receipt_file_asset_id: null,
  }))],
  totalEntries: 61,
};

test("Excel: the three sheets, trip kilometres and the driver filter", async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await buildLogExcelBuffer(report));
  assert.deepEqual(wb.worksheets.map((s) => s.name), ["Por vehículo", "Por chofer", "Registros"]);
  assert.equal(wb.getWorksheet("Por vehículo").getRow(2).getCell(10).value, 10.13);
  assert.equal(wb.getWorksheet("Por vehículo").getRow(2).getCell(2).value, 1000);
  assert.equal(wb.getWorksheet("Por chofer").rowCount, 2);
  assert.equal(wb.getWorksheet("Registros").getRow(2).getCell(3).value, "Cambio de odómetro");
  assert.equal(wb.getWorksheet("Registros").getRow(2).getCell(9).value, "Nuevo odómetro: 10 km");
  assert.equal(wb.getWorksheet("Registros").getRow(3).getCell(8).value, 300);
  assert.match(String(wb.getWorksheet("Registros").lastRow.getCell(1).value), /Faltan 1 registros/);
});

test("PDF: builds with several pages of entries", async () => {
  const pdf = await buildLogPdfBuffer(report);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  const pages = pdf.toString("latin1").match(/\/Type \/Page\b(?!s)/g).length;
  assert.ok(pages >= 3 && pages <= 5, `unexpected page count: ${pages}`);
});
