// Formatting and road geometry of the vehicle logbook.

export const LOG_KINDS = { fuel: "Carga", trip: "Viaje", reading: "Lectura de odómetro" };

const nf = (digits) => new Intl.NumberFormat("es-MX", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const [nf0, nf1, nf2] = [nf(0), nf(1), nf(2)];
export const formatKm = (value) => `${nf0.format(value)} km`;
export const formatLiters = (value) => `${nf1.format(value)} L`;
export const formatMoney = (value) => `$${nf2.format(value)}`;
export const formatYield = (value) => `${nf1.format(value)} km/L`;

const dateTime = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
export const formatMoment = (value) => dateTime.format(new Date(value)).replace(/\./g, "");

export function formatDuration(minutes) {
  if (minutes < 60) return `${Math.max(0, Math.round(minutes))} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 >= 1 ? `${hours} h ${Math.round(minutes % 60)} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

// Browser-local "YYYY-MM-DDTHH:mm", the format DateTimeField works with.
export function toLocalInput(value = new Date()) {
  const d = new Date(value);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Colour belongs to the driver, never to its position in the ranking: slots go
// by driver id (creation order), and past the seventh everyone is neutral. A
// company with up to seven drivers gets them from the whole list, so a driver
// looks the same in every vehicle and period.
export function driverColors(drivers, company = []) {
  const present = drivers.map((d) => d.driverId);
  const all = [...new Set([...company.map((d) => d.id), ...present])];
  const ids = (all.length <= 7 ? all : present).sort();
  return new Map(ids.map((id, i) => [id, i < 7 ? `var(--viz-${i + 1})` : "var(--viz-other)"]));
}

// Round marks between two odometer positions, about `target` of them.
export function roadTicks(fromKm, toKm, target = 5) {
  const span = toKm - fromKm;
  if (span <= 0) return [];
  const rough = span / target;
  const unit = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((n) => n * unit).find((n) => n >= rough));
  const ticks = [];
  for (let km = Math.ceil(fromKm / step) * step; km <= toKm; km += step) ticks.push(km);
  return ticks;
}
