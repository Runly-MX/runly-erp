// Period report of the vehicle logbook, in Excel and PDF.
import ExcelJS from "exceljs";
import { getConfiguredTimeZone } from "@runly/core";
import { drawPdfFooter, drawPdfHeader, normalizeHexColor, resolvePdfDocumentCtor } from "../../services/pdf-branding-service.js";
import { applyAutoFilter, applyHeaderStyle, applyWorkbookIdentity } from "./fleet-export-service.js";
import { FleetServiceError } from "./fleet-service.js";

const KIND_LABELS = { fuel: "Carga", trip: "Viaje", reading: "Lectura", replacement: "Cambio de odómetro" };
const isBlank = (value) => value === null || value === undefined;
const number = (value, digits = 0) => (isBlank(value) ? "" : Number(value).toLocaleString("es-MX", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const money = (value) => (isBlank(value) ? "" : `$${number(value, 2)}`);
const round = (value, digits) => (isBlank(value) ? null : Number(Number(value).toFixed(digits)));
const dayEs = (iso) => iso.split("-").reverse().join("/");
const newOdometer = (e) => (e.kind === "replacement" ? `Nuevo odómetro: ${number(e.new_odometer_km)} km` : null);
const driversOf = ({ summary, filters }) => summary.drivers.filter((d) => !filters.driver_id || d.driverId === filters.driver_id);

function moment(value) {
  if (!value) return "";
  return new Date(value).toLocaleString("es-MX", {
    timeZone: getConfiguredTimeZone(), day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  }).replace(",", "");
}

export async function buildLogExcelBuffer(report) {
  const { summary, entries, totalEntries, branding } = report;
  const wb = new ExcelJS.Workbook();
  applyWorkbookIdentity(wb, branding.companyName);
  // columns: [header, key, width, number format]
  const addSheet = (name, columns, rows) => {
    const sheet = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = columns.map(([header, key, width, numFmt]) => ({ header, key, width, style: numFmt ? { numFmt } : {} }));
    applyHeaderStyle(sheet.getRow(1));
    applyAutoFilter(sheet);
    rows.forEach((row) => sheet.addRow(row));
    return sheet;
  };

  addSheet("Por vehículo", [
    ["Matrícula", "plate", 14], ["Odómetro inicial", "fromOdometer", 16, "#,##0"], ["Odómetro final", "toOdometer", 16, "#,##0"],
    ["Km recorridos", "km", 14, "#,##0"], ["Km sin viaje", "untrackedKm", 14, "#,##0"], ["Viajes", "trips", 9],
    ["Cargas", "fuelLoads", 9], ["Litros", "liters", 11, "#,##0.00"], ["Gasto", "cost", 13, '"$"#,##0.00'],
    ["Km por litro", "kmPerLiter", 12, "0.00"], ["Costo por km", "costPerKm", 13, '"$"0.00'],
  ], summary.vehicles.map((v) => ({ ...v, liters: round(v.liters, 3), cost: round(v.cost, 2), kmPerLiter: round(v.kmPerLiter, 2), costPerKm: round(v.costPerKm, 2) })));

  addSheet("Por chofer", [
    ["Chofer", "name", 30], ["Viajes", "trips", 9], ["Km", "km", 12, "#,##0"], ["Horas en uso", "hours", 13, "#,##0.0"],
    ["Litros cargados", "liters", 15, "#,##0.00"], ["Gasto", "cost", 13, '"$"#,##0.00'],
  ], driversOf(report).map((d) => ({ ...d, liters: round(d.liters, 3), cost: round(d.cost, 2), hours: round(d.minutes / 60, 1) })));

  const log = addSheet("Registros", [
    ["Fecha", "at", 18], ["Matrícula", "plate", 14], ["Tipo", "kindLabel", 20], ["Chofer", "driver_name", 28],
    ["Odómetro", "odometer_km", 12, "#,##0"], ["Llegada", "endAt", 18], ["Odómetro llegada", "end_odometer_km", 17, "#,##0"],
    ["Km del viaje", "tripKm", 13, "#,##0"], ["Destino", "destination", 30], ["Litros", "liters", 10, "#,##0.00"],
    ["Importe", "total_cost", 13, '"$"#,##0.00'], ["Tanque lleno", "full", 13], ["Estación", "station", 22],
    ["Ticket", "receipt", 9], ["Notas", "notes", 40],
  ], entries.map((e) => ({
    ...e,
    at: moment(e.occurred_at),
    endAt: moment(e.ended_at),
    kindLabel: KIND_LABELS[e.kind],
    destination: newOdometer(e) ?? e.destination,
    tripKm: e.ended_at ? e.end_odometer_km - e.odometer_km : null,
    full: e.kind === "fuel" ? (e.full_tank ? "Sí" : "No") : "",
    receipt: e.receipt_file_asset_id ? "Sí" : "",
  })));
  if (totalEntries > entries.length) log.addRow({ at: `Faltan ${totalEntries - entries.length} registros: acorta el periodo.` });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function buildLogPdfBuffer(report) {
  const { filters, summary, entries, totalEntries, branding } = report;
  const PDFDocument = await resolvePdfDocumentCtor();
  if (typeof PDFDocument !== "function") throw new FleetServiceError("La generación de PDF no está disponible.", 503);

  const doc = new PDFDocument({ margin: 0, size: "LETTER", layout: "landscape", bufferPages: true });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const LEFT = 44;
  const WIDTH = doc.page.width - LEFT * 2;
  const BOTTOM = doc.page.height - 48;
  const brand = normalizeHexColor(branding.primaryColor, "#0F766E");
  const INK = "#0F172A";
  const MUTED = "#64748B";
  const header = () => drawPdfHeader(doc, { branding, title: "Bitácora de vehículos", subtitle: `Del ${dayEs(filters.from)} al ${dayEs(filters.to)}` });
  let y = header();

  const breakPage = (height) => {
    if (y + height <= BOTTOM) return false;
    doc.addPage();
    y = header();
    return true;
  };

  // columns: [label, width share, align, value(row)]
  function table(title, columns, rows, empty) {
    breakPage(64);
    doc.font("Helvetica-Bold").fontSize(11).fillColor(INK).text(title, LEFT, y, { lineBreak: false });
    y += 20;
    if (!rows.length) {
      doc.font("Helvetica").fontSize(9).fillColor(MUTED).text(empty, LEFT, y, { lineBreak: false });
      y += 26;
      return;
    }
    const shares = columns.reduce((acc, col) => acc + col[1], 0);
    const line = (cells, font, color) => {
      let x = LEFT;
      columns.forEach(([, share, align], i) => {
        const w = (share / shares) * WIDTH;
        doc.font(font).fontSize(8).fillColor(color).text(String(cells[i] ?? ""), x + 3, y + 4, { width: w - 6, height: 10, align, lineBreak: false, ellipsis: true });
        x += w;
      });
    };
    const head = () => {
      line(columns.map((col) => col[0]), "Helvetica-Bold", MUTED);
      doc.lineWidth(0.8).moveTo(LEFT, y + 17).lineTo(LEFT + WIDTH, y + 17).stroke(brand);
      y += 19;
    };
    head();
    for (const row of rows) {
      if (breakPage(18)) head();
      line(columns.map((col) => col[3](row)), "Helvetica", INK);
      doc.lineWidth(0.4).moveTo(LEFT, y + 17).lineTo(LEFT + WIDTH, y + 17).stroke("#E2E8F0");
      y += 18;
    }
    y += 18;
  }

  const t = summary.totals;
  const facts = [
    ["Recorrido", `${number(t.km)} km`],
    ["Combustible", `${number(t.liters, 1)} L`],
    ["Gasto", money(t.cost)],
    ["Rendimiento", t.kmPerLiter ? `${number(t.kmPerLiter, 2)} km/L` : "Sin datos"],
    ["Costo por km", t.costPerKm ? money(t.costPerKm) : "Sin datos"],
    ["Km sin viaje", `${number(t.untrackedKm)} km`],
  ];
  facts.forEach(([label, value], i) => {
    const x = LEFT + (WIDTH / facts.length) * i;
    doc.font("Helvetica").fontSize(8).fillColor(MUTED).text(label, x, y, { lineBreak: false });
    doc.font("Helvetica-Bold").fontSize(14).fillColor(INK).text(value, x, y + 12, { lineBreak: false });
  });
  y += 50;

  table("Por vehículo", [
    ["Matrícula", 1.3, "left", (v) => v.plate],
    ["Inicial", 1, "right", (v) => number(v.fromOdometer)],
    ["Final", 1, "right", (v) => number(v.toOdometer)],
    ["Km", 1, "right", (v) => number(v.km)],
    ["Sin viaje", 1, "right", (v) => number(v.untrackedKm)],
    ["Viajes", 0.8, "right", (v) => v.trips],
    ["Litros", 1, "right", (v) => number(v.liters, 1)],
    ["Gasto", 1.2, "right", (v) => money(v.cost)],
    ["Km/L", 0.9, "right", (v) => number(v.kmPerLiter, 2)],
    ["Costo/km", 1, "right", (v) => money(v.costPerKm)],
  ], summary.vehicles, "Sin movimientos en el periodo.");
  table("Por chofer", [
    ["Chofer", 3, "left", (d) => d.name],
    ["Viajes", 1, "right", (d) => d.trips],
    ["Km", 1, "right", (d) => number(d.km)],
    ["Horas en uso", 1.2, "right", (d) => number(d.minutes / 60, 1)],
    ["Litros cargados", 1.3, "right", (d) => number(d.liters, 1)],
    ["Gasto", 1.3, "right", (d) => money(d.cost)],
  ], driversOf(report), "Sin choferes en el periodo.");
  table("Registros", [
    ["Fecha", 1.5, "left", (e) => moment(e.occurred_at)],
    ["Matrícula", 1.1, "left", (e) => e.plate],
    ["Tipo", 1.5, "left", (e) => KIND_LABELS[e.kind]],
    ["Chofer", 2, "left", (e) => e.driver_name],
    ["Odómetro", 1, "right", (e) => number(e.odometer_km)],
    ["Llegada", 1.5, "left", (e) => (e.kind === "trip" ? moment(e.ended_at) || "En uso" : "")],
    ["Km", 0.8, "right", (e) => (e.ended_at ? number(e.end_odometer_km - e.odometer_km) : "")],
    ["Litros", 0.8, "right", (e) => number(e.liters, 1)],
    ["Importe", 1.1, "right", (e) => money(e.total_cost)],
    ["Destino o estación", 2, "left", (e) => newOdometer(e) ?? e.destination ?? e.station],
  ], entries, "Sin registros en el periodo.");
  if (totalEntries > entries.length) {
    breakPage(16);
    doc.font("Helvetica").fontSize(8).fillColor(MUTED).text(`Faltan ${totalEntries - entries.length} registros: acorta el periodo.`, LEFT, y, { lineBreak: false });
  }

  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i += 1) {
    doc.switchToPage(pages.start + i);
    drawPdfFooter(doc, { branding, pageNumber: i + 1, totalPages: pages.count });
  }
  doc.end();
  return done;
}
