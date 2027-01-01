// Pure calculations of the vehicle logbook. Entries are fleet_log_entry rows of
// ONE vehicle; positions are odometer kilometres.

const HIGH_CONSUMPTION_RATIO = 0.8;
const MIN_BASELINE_STRETCHES = 3;

const byOdometer = (a, b) => a.odometer_km - b.odometer_km || new Date(a.occurred_at) - new Date(b.occurred_at);
const sum = (rows, pick) => rows.reduce((total, row) => total + (Number(pick(row)) || 0), 0);

// Kilometres between two full tanks over the litres loaded after the first one.
// Partial loads add litres to the stretch; `missed_previous` says a load was
// never recorded, so the stretch that ends there cannot be measured.
export function fuelStretches(fuelEntries) {
  const out = [];
  let lastFullKm = null;
  let liters = 0;
  for (const entry of [...fuelEntries].sort(byOdometer)) {
    if (entry.missed_previous) lastFullKm = null;
    liters += Number(entry.liters);
    if (!entry.full_tank) continue;
    const km = lastFullKm === null ? 0 : entry.odometer_km - lastFullKm;
    if (km > 0) {
      const kmPerLiter = km / liters;
      const earlier = out.length >= MIN_BASELINE_STRETCHES ? sum(out, (s) => s.km) / sum(out, (s) => s.liters) : null;
      out.push({
        entryId: entry.id,
        occurredAt: entry.occurred_at,
        fromKm: lastFullKm,
        toKm: entry.odometer_km,
        km,
        liters,
        kmPerLiter,
        usualKmPerLiter: earlier,
        high: earlier !== null && kmPerLiter < earlier * HIGH_CONSUMPTION_RATIO,
      });
    }
    lastFullKm = entry.odometer_km;
    liters = 0;
  }
  return out;
}

// The road between two odometer positions: one piece per trip and a "gap" for
// every kilometre that no trip covers. An open trip runs up to the last reading.
export function roadPieces(trips, fromKm, toKm) {
  const pieces = [];
  let at = fromKm;
  for (const trip of [...trips].sort(byOdometer)) {
    const start = Math.max(trip.odometer_km, at);
    const end = Math.min(trip.end_odometer_km ?? toKm, toKm);
    if (end <= start) continue;
    if (start > at) pieces.push({ type: "gap", fromKm: at, toKm: start, km: start - at });
    pieces.push({
      type: "trip", entryId: trip.id, driverId: trip.driver_id, fromKm: start, toKm: end, km: end - start, open: !trip.ended_at,
    });
    at = end;
  }
  if (toKm > at) pieces.push({ type: "gap", fromKm: at, toKm, km: toKm - at });
  return pieces;
}

// One vehicle in a period. `entries` are the ones of the period, `fuelHistory`
// also brings earlier loads (a stretch may start before the period).
export function summarizeVehicle({ entries, fuelHistory, fromKm, toKm, from }) {
  const fuel = entries.filter((e) => e.kind === "fuel");
  const trips = entries.filter((e) => e.kind === "trip");
  const hasRoad = fromKm !== null && toKm !== null;
  const km = hasRoad ? Math.max(0, toKm - fromKm) : 0;
  const pieces = hasRoad ? roadPieces(trips, fromKm, toKm) : [];
  const stretches = fuelStretches(fuelHistory).filter((s) => new Date(s.occurredAt) >= from);
  const cost = sum(fuel, (e) => e.total_cost);
  const measuredLiters = sum(stretches, (s) => s.liters);
  return {
    km,
    fromKm,
    toKm,
    liters: sum(fuel, (e) => e.liters),
    cost,
    fuelLoads: fuel.length,
    trips: trips.length,
    measuredKm: sum(stretches, (s) => s.km),
    measuredLiters,
    kmPerLiter: measuredLiters ? sum(stretches, (s) => s.km) / measuredLiters : null,
    costPerKm: km && cost ? cost / km : null,
    untrackedKm: sum(pieces.filter((p) => p.type === "gap"), (p) => p.km),
    pieces,
    stretches,
  };
}

export function summarizeDrivers(entries, pieces) {
  const drivers = new Map();
  const of = (id, name) => {
    if (!drivers.has(id)) drivers.set(id, { driverId: id, name, trips: 0, km: 0, minutes: 0, liters: 0, cost: 0 });
    return drivers.get(id);
  };
  for (const e of entries) {
    if (!e.driver_id) continue;
    const row = of(e.driver_id, e.driver_name);
    if (e.kind === "trip") {
      row.trips += 1;
      if (e.ended_at) row.minutes += Math.round((new Date(e.ended_at) - new Date(e.occurred_at)) / 60000);
    }
    if (e.kind === "fuel") {
      row.liters += Number(e.liters) || 0;
      row.cost += Number(e.total_cost) || 0;
    }
  }
  for (const piece of pieces) if (piece.type === "trip" && drivers.has(piece.driverId)) drivers.get(piece.driverId).km += piece.km;
  return [...drivers.values()].sort((a, b) => b.km - a.km || a.name.localeCompare(b.name, "es"));
}

// Each entry is one or two readings of the odometer.
function readings(entry) {
  const start = { entry, at: new Date(entry.occurred_at).getTime(), km: entry.odometer_km };
  return entry.ended_at ? [start, { entry, at: new Date(entry.ended_at).getTime(), km: entry.end_odometer_km }] : [start];
}

// Why `candidate` cannot be saved beside the vehicle's other entries, or null:
// the odometer never goes down, and two trips cannot share the same moment.
// Forms work in minutes: a new entry goes after the ones already in its minute.
export function findConflict(others, candidate, { isNew = false } = {}) {
  const taken = others.flatMap(readings);
  for (const mine of readings(candidate)) {
    const ahead = taken.filter((r) => (r.at < mine.at || (isNew && r.at === mine.at)) && r.km > mine.km).sort((a, b) => b.km - a.km)[0];
    if (ahead) return { reason: "below", km: mine.km, other: ahead };
    const behind = taken.filter((r) => r.at > mine.at && r.km < mine.km).sort((a, b) => a.km - b.km)[0];
    if (behind) return { reason: "above", km: mine.km, other: behind };
  }
  if (candidate.kind !== "trip") return null;
  const start = new Date(candidate.occurred_at).getTime();
  const end = candidate.ended_at ? new Date(candidate.ended_at).getTime() : Infinity;
  const overlap = others.find((e) => e.kind === "trip"
    && new Date(e.occurred_at).getTime() < end
    && (e.ended_at ? new Date(e.ended_at).getTime() : Infinity) > start);
  return overlap ? { reason: "overlap", other: { entry: overlap } } : null;
}
